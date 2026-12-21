// Package rebase starts and reads detached Codex rebase runs. The run directory
// under ~/.triage/rebase-runs is the only source of truth, so status survives a
// sidecar restart. Triage owns worktree creation and cleanup; Codex owns the
// rebase, conflict resolution and leased push.
package rebase

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	maxLogLine     = 64 << 10
	maxLogTail     = 8 << 10
	maxEventsScan  = 1 << 20
	maxMessageSize = 240
)

// Error codes returned to the API layer.
const (
	CodeHeadMoved      = "head_moved"
	CodeAlreadyRunning = "already_running"
	CodeGitFailed      = "git_failed"
	CodeSpawn          = "spawn_failed"
)

// Error is a classified runner failure with a message safe for the webview.
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Message }

// Run is the durable record written to run.json.
type Run struct {
	RunID        string    `json:"runID"`
	Owner        string    `json:"owner"`
	Repo         string    `json:"repo"`
	Number       int       `json:"number"`
	Branch       string    `json:"branch"`
	BaseBranch   string    `json:"baseBranch"`
	HeadSHA      string    `json:"headSHA"`
	SourcePath   string    `json:"sourcePath"`
	WorktreePath string    `json:"worktreePath"`
	PID          int       `json:"pid"`
	StartedAt    time.Time `json:"startedAt"`
}

// View is the status read from one run directory.
type View struct {
	RunID      string
	Repo       string
	Number     int
	Branch     string
	BaseBranch string
	HeadSHA    string
	SessionID  string
	Status     string
	ExitCode   *int
	StartedAt  time.Time
	FinishedAt *time.Time
	Log        string
}

// StartInput describes one launch request.
type StartInput struct {
	RunsDir    string
	SourcePath string
	Owner      string
	Repo       string
	Number     int
	Branch     string
	BaseBranch string
	HeadSHA    string
}

// DefaultRunsDir is ~/.triage/rebase-runs.
func DefaultRunsDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("rebase: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "rebase-runs"), nil
}

// WorktreesRoot returns the sibling ~/.triage/rebase-worktrees root for a runs
// directory, keeping rebase worktrees separate from review worktrees.
func WorktreesRoot(runsDir string) string {
	return filepath.Join(filepath.Dir(runsDir), "rebase-worktrees")
}

const promptTemplate = `You are in a Git worktree for %s/%s at %s, detached at %s.
Rebase branch %s onto origin/%s, resolve every conflict, and push the result.
Use: git push --force-with-lease=refs/heads/%s:%s origin HEAD:refs/heads/%s
Work only in this worktree. Do not touch any other checkout, branch or file outside it.
Do not remove the worktree or clean up; Triage does that.
Do not stop until the push succeeds or you cannot continue, then explain what failed.
`

const wrapperScript = `#!/bin/sh
run_dir="$1"
source_path="$2"
worktree_path="$3"
cd "$run_dir" || exit 1
codex exec --model gpt-6.2-sol --json \
  --sandbox danger-full-access \
  -c 'approval_policy="never"' \
  - < prompt.txt > events.jsonl 2> stderr.log
code="$?"
{
  git -C "$source_path" worktree remove --force "$worktree_path" &&
  git -C "$source_path" worktree prune
} 2> cleanup.log
printf '%s\n' "$code" > exit.tmp && mv exit.tmp exit
`

// Start sweeps dead runs for the checkout, fetches and verifies the PR head,
// creates a detached worktree, then starts the wrapper session.
func Start(ctx context.Context, in StartInput) (*View, error) {
	if in.Number <= 0 || !validRef("refs/heads/"+in.Branch) || !validRef("refs/heads/"+in.BaseBranch) || !validSHA(in.HeadSHA) {
		return nil, &Error{Code: CodeGitFailed, Message: "Invalid pull request branch or head commit."}
	}
	if strings.TrimSpace(in.RunsDir) == "" || strings.TrimSpace(in.SourcePath) == "" {
		return nil, &Error{Code: CodeGitFailed, Message: "A configured repository path is required."}
	}

	unlock := lockLaunch(launchKey(in))
	defer unlock()
	if Active(in.RunsDir, in.Owner, in.Repo, in.Number) {
		return nil, &Error{Code: CodeAlreadyRunning, Message: "A rebase is already running for this pull request."}
	}

	Sweep(in.RunsDir, in.SourcePath)

	if err := fetchBranches(ctx, in.SourcePath, in.Branch, in.BaseBranch); err != nil {
		return nil, err
	}
	head, err := gitOutput(ctx, in.SourcePath, "rev-parse", "--verify", "refs/remotes/origin/"+in.Branch+"^{commit}")
	if err != nil {
		return nil, &Error{Code: CodeGitFailed, Message: "Resolving the pulled branch failed."}
	}
	if !strings.EqualFold(head, in.HeadSHA) {
		return nil, &Error{Code: CodeHeadMoved, Message: "The pull request head changed. Refresh the PR and try again."}
	}

	runID, err := newRunID(in.RunsDir)
	if err != nil {
		return nil, &Error{Code: CodeGitFailed, Message: "Could not allocate a rebase run directory."}
	}
	worktrees := WorktreesRoot(in.RunsDir)
	if err := os.MkdirAll(worktrees, 0o700); err != nil {
		return nil, &Error{Code: CodeGitFailed, Message: "Could not create the rebase worktree root."}
	}
	worktreePath := filepath.Join(worktrees, "rebase-"+runID)
	if _, err := gitOutput(ctx, in.SourcePath, "worktree", "add", "--detach", worktreePath, in.HeadSHA); err != nil {
		return nil, &Error{Code: CodeGitFailed, Message: "Creating the rebase worktree failed."}
	}

	runDir := filepath.Join(in.RunsDir, runID)
	var lockFile *os.File
	cleanup := func() {
		if lockFile != nil {
			_ = lockFile.Close()
			lockFile = nil
		}
		removeWorktree(in.SourcePath, worktreePath)
		_ = os.RemoveAll(runDir)
	}
	if err := os.MkdirAll(runDir, 0o700); err != nil {
		cleanup()
		return nil, &Error{Code: CodeGitFailed, Message: "Could not create the rebase run directory."}
	}
	lockFile, err = os.OpenFile(filepath.Join(runDir, "lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		cleanup()
		return nil, &Error{Code: CodeGitFailed, Message: "Could not create the rebase run lock."}
	}
	if err := syscall.Flock(int(lockFile.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		cleanup()
		return nil, &Error{Code: CodeGitFailed, Message: "Could not lock the rebase run."}
	}

	owner, repo, _ := strings.Cut(in.Repo, "/")
	if owner == "" || repo == "" {
		owner, repo = in.Owner, in.Repo
	}
	prompt := fmt.Sprintf(promptTemplate,
		owner, repo, worktreePath, in.HeadSHA,
		in.Branch, in.BaseBranch,
		in.Branch, in.HeadSHA, in.Branch)
	if err := os.WriteFile(filepath.Join(runDir, "prompt.txt"), []byte(prompt), 0o600); err != nil {
		cleanup()
		return nil, &Error{Code: CodeGitFailed, Message: "Could not write the rebase prompt."}
	}
	scriptPath := filepath.Join(runDir, "run.sh")
	if err := os.WriteFile(scriptPath, []byte(wrapperScript), 0o700); err != nil {
		cleanup()
		return nil, &Error{Code: CodeGitFailed, Message: "Could not write the rebase wrapper."}
	}

	cmd := exec.Command("/bin/sh", scriptPath, runDir, in.SourcePath, worktreePath)
	cmd.Dir = runDir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	cmd.Env = allowedEnv()
	cmd.ExtraFiles = []*os.File{lockFile}
	if err := cmd.Start(); err != nil {
		cleanup()
		return nil, &Error{Code: CodeSpawn, Message: "Could not start the rebase runner: " + firstLine(err.Error())}
	}
	// The child holds the lock fd; close the parent copy so liveness tracks
	// the wrapper even after a sidecar restart or PID reuse.
	_ = lockFile.Close()
	lockFile = nil
	go func() { _ = cmd.Wait() }()

	run := Run{
		RunID:        runID,
		Owner:        owner,
		Repo:         repo,
		Number:       in.Number,
		Branch:       in.Branch,
		BaseBranch:   in.BaseBranch,
		HeadSHA:      in.HeadSHA,
		SourcePath:   in.SourcePath,
		WorktreePath: worktreePath,
		PID:          cmd.Process.Pid,
		StartedAt:    time.Now().UTC(),
	}
	if err := writeRun(filepath.Join(runDir, "run.json"), run); err != nil {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		cleanup()
		return nil, &Error{Code: CodeGitFailed, Message: "Could not record the rebase run."}
	}
	return &View{
		RunID:      run.RunID,
		Repo:       run.Owner + "/" + run.Repo,
		Number:     run.Number,
		Branch:     run.Branch,
		BaseBranch: run.BaseBranch,
		HeadSHA:    run.HeadSHA,
		Status:     "running",
		StartedAt:  run.StartedAt,
	}, nil
}

// Active reports whether any live run exists for the pull request.
func Active(runsDir, owner, repo string, number int) bool {
	runs, err := readRuns(runsDir)
	if err != nil {
		return false
	}
	for _, entry := range runs {
		if !samePR(entry.run, owner, repo, number) {
			continue
		}
		if !hasExit(entry.dir) && runAlive(entry.dir, entry.run.PID) {
			return true
		}
	}
	return false
}

// Latest returns the newest run for the pull request, or nil when none exists.
func Latest(runsDir, owner, repo string, number int) (*View, error) {
	runs, err := readRuns(runsDir)
	if err != nil {
		return nil, err
	}
	var newest *runEntry
	for i := range runs {
		entry := &runs[i]
		if !samePR(entry.run, owner, repo, number) {
			continue
		}
		if newest == nil || entry.run.StartedAt.After(newest.run.StartedAt) ||
			(entry.run.StartedAt.Equal(newest.run.StartedAt) && entry.run.RunID > newest.run.RunID) {
			newest = entry
		}
	}
	if newest == nil {
		return nil, nil
	}
	return buildView(newest.dir, newest.run)
}

// Sweep removes orphaned worktrees for finished or dead runs and prunes old
// finished run directories, keeping the newest finished run per PR plus any
// live run. Dead runs without an exit file stay on disk the first time and read
// as lost until the next sweep.
func Sweep(runsDir, sourcePath string) {
	runs, err := readRuns(runsDir)
	if err != nil {
		return
	}
	cleanSource := filepath.Clean(sourcePath)
	type group struct {
		key     string
		entries []runEntry
	}
	groups := map[string]*group{}
	for _, entry := range runs {
		live := !hasExit(entry.dir) && runAlive(entry.dir, entry.run.PID)
		if hasExit(entry.dir) {
			// The wrapper normally removed its worktree; retry a failed cleanup.
			if filepath.Clean(entry.run.SourcePath) == cleanSource && worktreeExists(entry.run.WorktreePath) {
				removeWorktree(entry.run.SourcePath, entry.run.WorktreePath)
			}
		} else if !live && filepath.Clean(entry.run.SourcePath) == cleanSource {
			removeWorktree(entry.run.SourcePath, entry.run.WorktreePath)
		}
		key := strings.ToLower(entry.run.Owner + "/" + entry.run.Repo + "#" + strconv.Itoa(entry.run.Number))
		g := groups[key]
		if g == nil {
			g = &group{key: key}
			groups[key] = g
		}
		g.entries = append(g.entries, entry)
	}
	for _, g := range groups {
		var newest *runEntry
		for i := range g.entries {
			entry := &g.entries[i]
			if !hasExit(entry.dir) && runAlive(entry.dir, entry.run.PID) {
				continue
			}
			if newest == nil || entry.run.StartedAt.After(newest.run.StartedAt) ||
				(entry.run.StartedAt.Equal(newest.run.StartedAt) && entry.run.RunID > newest.run.RunID) {
				newest = entry
			}
		}
		for i := range g.entries {
			entry := &g.entries[i]
			if entry == newest || (!hasExit(entry.dir) && runAlive(entry.dir, entry.run.PID)) {
				continue
			}
			if worktreeExists(entry.run.WorktreePath) {
				removeWorktree(entry.run.SourcePath, entry.run.WorktreePath)
			}
			_ = os.RemoveAll(entry.dir)
		}
	}
}

// Clear removes finished run directories and their worktrees, leaving live
// runs untouched. It backs the Settings clear-worktrees action.
func Clear(runsDir string) (int, error) {
	runs, err := readRuns(runsDir)
	if err != nil {
		return 0, err
	}
	removed := 0
	active := false
	for _, entry := range runs {
		if !hasExit(entry.dir) && runAlive(entry.dir, entry.run.PID) {
			active = true
			continue
		}
		if worktreeExists(entry.run.WorktreePath) {
			removeWorktree(entry.run.SourcePath, entry.run.WorktreePath)
		}
		if err := os.RemoveAll(entry.dir); err != nil {
			return removed, err
		}
		removed++
	}
	if !active {
		if err := os.RemoveAll(WorktreesRoot(runsDir)); err != nil {
			return removed, err
		}
	}
	return removed, nil
}

func worktreeExists(path string) bool {
	if strings.TrimSpace(path) == "" {
		return false
	}
	_, err := os.Stat(path)
	return err == nil
}

type runEntry struct {
	dir string
	run Run
}

func readRuns(runsDir string) ([]runEntry, error) {
	entries, err := os.ReadDir(runsDir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	runs := make([]runEntry, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		dir := filepath.Join(runsDir, entry.Name())
		data, err := os.ReadFile(filepath.Join(dir, "run.json"))
		if err != nil {
			continue
		}
		var run Run
		if json.Unmarshal(data, &run) != nil || run.RunID == "" {
			continue
		}
		runs = append(runs, runEntry{dir: dir, run: run})
	}
	return runs, nil
}

func samePR(run Run, owner, repo string, number int) bool {
	return run.Number == number && strings.EqualFold(run.Owner, owner) && strings.EqualFold(run.Repo, repo)
}

func buildView(runDir string, run Run) (*View, error) {
	view := &View{
		RunID:      run.RunID,
		Repo:       run.Owner + "/" + run.Repo,
		Number:     run.Number,
		Branch:     run.Branch,
		BaseBranch: run.BaseBranch,
		HeadSHA:    run.HeadSHA,
		StartedAt:  run.StartedAt,
	}
	sessionID, eventsLog, err := parseEvents(filepath.Join(runDir, "events.jsonl"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	view.SessionID = sessionID
	stderr, _ := readTail(filepath.Join(runDir, "stderr.log"), maxLogTail)
	view.Log = tail(eventsLog+stderr, maxLogTail)

	exitPath := filepath.Join(runDir, "exit")
	if info, statErr := os.Stat(exitPath); statErr == nil {
		finished := info.ModTime().UTC()
		view.FinishedAt = &finished
		raw, _ := os.ReadFile(exitPath)
		code, parseErr := strconv.Atoi(strings.TrimSpace(string(raw)))
		if parseErr == nil && code == 0 {
			view.Status = "succeeded"
		} else {
			view.Status = "failed"
			if parseErr == nil {
				view.ExitCode = &code
			}
		}
		return view, nil
	}
	if runAlive(runDir, run.PID) {
		view.Status = "running"
	} else {
		view.Status = "lost"
	}
	return view, nil
}

func hasExit(runDir string) bool {
	_, err := os.Stat(filepath.Join(runDir, "exit"))
	return err == nil
}

// runAlive reports whether the run's wrapper still holds the run lock. Older
// run directories without a lock fall back to the PID check.
func runAlive(runDir string, pid int) bool {
	lockPath := filepath.Join(runDir, "lock")
	file, err := os.OpenFile(lockPath, os.O_RDWR, 0)
	if err == nil {
		defer file.Close()
		err := syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
		if err != nil {
			return errors.Is(err, syscall.EWOULDBLOCK) || errors.Is(err, syscall.EAGAIN)
		}
		_ = syscall.Flock(int(file.Fd()), syscall.LOCK_UN)
		return false
	}
	if !errors.Is(err, os.ErrNotExist) {
		return alivePID(pid)
	}
	return alivePID(pid)
}

func alivePID(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := syscall.Kill(pid, 0)
	return err == nil || errors.Is(err, syscall.EPERM)
}

func parseEvents(path string) (string, string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", "", err
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		return "", "", err
	}
	var sessionID string
	// thread.started is the first event; read only that line for the session.
	first := bufio.NewReaderSize(file, maxLogLine)
	if line, readErr := first.ReadSlice('\n'); readErr == nil || errors.Is(readErr, io.EOF) {
		sessionID = eventSessionID(line)
	}

	size := info.Size()
	start := int64(0)
	if size > maxEventsScan {
		start = size - maxEventsScan
		if _, err := file.Seek(start, io.SeekStart); err != nil {
			return "", "", err
		}
		if _, err := bufio.NewReaderSize(file, maxLogLine).ReadSlice('\n'); err != nil && !errors.Is(err, io.EOF) {
			return "", "", err
		}
	} else if _, err := file.Seek(0, io.SeekStart); err != nil {
		return "", "", err
	}

	var log strings.Builder
	appendLog := func(text string) {
		if log.Len() > 0 {
			log.WriteByte('\n')
		}
		log.WriteString(text)
		value := log.String()
		if len(value) > maxLogTail {
			log.Reset()
			log.WriteString(value[len(value)-maxLogTail:])
		}
	}
	reader := bufio.NewReaderSize(file, maxLogLine)
	for {
		line, readErr := reader.ReadSlice('\n')
		if errors.Is(readErr, bufio.ErrBufferFull) {
			for errors.Is(readErr, bufio.ErrBufferFull) {
				_, readErr = reader.ReadSlice('\n')
			}
			if readErr != nil {
				break
			}
			continue
		}
		if len(line) > 0 {
			trimmed := []byte(strings.TrimSpace(string(line)))
			var event eventLine
			if len(trimmed) <= maxLogLine && json.Unmarshal(trimmed, &event) == nil {
				switch {
				case event.Type == "thread.started" && sessionID == "":
					sessionID = event.ThreadID
				case event.Type == "item.completed" && event.Item.Type == "agent_message":
					appendLog(event.Item.Text)
				case event.Type == "error":
					appendLog(event.Message)
				}
			}
		}
		if readErr != nil {
			break
		}
	}
	return sessionID, log.String(), nil
}

type eventLine struct {
	Type     string `json:"type"`
	ThreadID string `json:"thread_id"`
	Message  string `json:"message"`
	Item     struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"item"`
}

func eventSessionID(line []byte) string {
	trimmed := []byte(strings.TrimSpace(string(line)))
	if len(trimmed) == 0 || len(trimmed) > maxLogLine {
		return ""
	}
	var event eventLine
	if json.Unmarshal(trimmed, &event) != nil || event.Type != "thread.started" {
		return ""
	}
	return event.ThreadID
}

func readTail(path string, limit int64) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return "", err
	}
	size := info.Size()
	if size > limit {
		if _, err := file.Seek(size-limit, io.SeekStart); err != nil {
			return "", err
		}
	}
	data, err := io.ReadAll(io.LimitReader(file, limit))
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func tail(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return value[len(value)-limit:]
}

func writeRun(path string, run Run) error {
	data, err := json.Marshal(run)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func newRunID(runsDir string) (string, error) {
	for i := 0; i < 8; i++ {
		var raw [4]byte
		if _, err := rand.Read(raw[:]); err != nil {
			return "", err
		}
		id := "rb-" + hex.EncodeToString(raw[:])
		if _, err := os.Stat(filepath.Join(runsDir, id)); errors.Is(err, os.ErrNotExist) {
			return id, nil
		}
	}
	return "", errors.New("rebase: could not allocate a run id")
}

func fetchBranches(ctx context.Context, source, branch, base string) error {
	refspecs := []string{
		"+refs/heads/" + branch + ":refs/remotes/origin/" + branch,
	}
	if base != branch {
		refspecs = append(refspecs, "+refs/heads/"+base+":refs/remotes/origin/"+base)
	}
	args := append([]string{"fetch", "--no-tags", "origin"}, refspecs...)
	if _, err := gitOutput(ctx, source, args...); err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return &Error{Code: CodeGitFailed, Message: "Fetching the pull request branches timed out."}
		}
		return &Error{Code: CodeGitFailed, Message: "Fetching the pull request branches failed: " + err.Error()}
	}
	return nil
}

func gitOutput(ctx context.Context, dir string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	env := make([]string, 0, len(os.Environ())+1)
	for _, entry := range os.Environ() {
		if strings.HasPrefix(entry, "GIT_TERMINAL_PROMPT=") {
			continue
		}
		env = append(env, entry)
	}
	cmd.Env = append(env, "GIT_TERMINAL_PROMPT=0")
	out, err := cmd.CombinedOutput()
	if err != nil {
		detail := firstLine(string(out))
		if detail == "" {
			detail = firstLine(err.Error())
		}
		wrapped := err
		if ctxErr := ctx.Err(); ctxErr != nil {
			wrapped = ctxErr
		}
		return "", &gitError{detail: detail, err: wrapped}
	}
	return strings.TrimSpace(string(out)), nil
}

// gitError keeps the underlying command/context error while exposing only the
// sanitized one-line detail to the webview.
type gitError struct {
	detail string
	err    error
}

func (e *gitError) Error() string {
	if e.detail != "" {
		return e.detail
	}
	return firstLine(e.err.Error())
}

func (e *gitError) Unwrap() error { return e.err }

func removeWorktree(sourcePath, worktreePath string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	_, _ = gitOutput(ctx, sourcePath, "worktree", "remove", "--force", worktreePath)
	_, _ = gitOutput(ctx, sourcePath, "worktree", "prune")
}

func validRef(ref string) bool {
	if ref == "" || strings.HasPrefix(ref, "-") || strings.ContainsAny(ref, " ~^:?*[\\") {
		return false
	}
	cmd := exec.Command("git", "check-ref-format", ref)
	return cmd.Run() == nil
}

func validSHA(sha string) bool {
	if len(sha) < 7 || len(sha) > 64 {
		return false
	}
	for i := 0; i < len(sha); i++ {
		c := sha[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}

var launchLocks sync.Map

func launchKey(in StartInput) string {
	return strings.ToLower(filepath.Clean(in.RunsDir)) + "|" +
		strings.ToLower(in.Owner) + "/" + strings.ToLower(in.Repo) + "|" + strconv.Itoa(in.Number)
}

func lockLaunch(key string) func() {
	lock, _ := launchLocks.LoadOrStore(key, &sync.Mutex{})
	mu := lock.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

func allowedEnv() []string {
	env := make([]string, 0, 8)
	for _, key := range []string{"HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG", "SSH_AUTH_SOCK"} {
		if value, ok := os.LookupEnv(key); ok {
			env = append(env, key+"="+value)
		}
	}
	return env
}

var credentialPattern = regexp.MustCompile(`([a-zA-Z][a-zA-Z0-9+.-]*://)[^@\s/]+@`)

func firstLine(value string) string {
	value = strings.TrimSpace(value)
	if i := strings.IndexAny(value, "\r\n"); i >= 0 {
		value = value[:i]
	}
	value = strings.TrimSpace(credentialPattern.ReplaceAllString(value, "${1}***@"))
	if len(value) > maxMessageSize {
		value = strings.TrimSpace(value[:maxMessageSize])
	}
	return value
}
