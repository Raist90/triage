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
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	maxLogLine     = 64 << 10
	maxLogTail     = 8 << 10
	maxMessageSize = 240
)

// Error codes returned to the API layer.
const (
	CodeHeadMoved = "head_moved"
	CodeGitFailed = "git_failed"
	CodeSpawn     = "spawn_failed"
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
	cleanup := func() {
		removeWorktree(in.SourcePath, worktreePath)
		_ = os.RemoveAll(runDir)
	}
	if err := os.MkdirAll(runDir, 0o700); err != nil {
		cleanup()
		return nil, &Error{Code: CodeGitFailed, Message: "Could not create the rebase run directory."}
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
	if err := cmd.Start(); err != nil {
		cleanup()
		return nil, &Error{Code: CodeSpawn, Message: "Could not start the rebase runner: " + firstLine(err.Error())}
	}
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
		if !hasExit(entry.dir) && alive(entry.run.PID) {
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

// Sweep removes orphaned worktrees for runs whose wrapper is dead without an
// exit file. The run stays on disk and reads as lost.
func Sweep(runsDir, sourcePath string) {
	runs, err := readRuns(runsDir)
	if err != nil {
		return
	}
	cleanSource := filepath.Clean(sourcePath)
	for _, entry := range runs {
		if filepath.Clean(entry.run.SourcePath) != cleanSource {
			continue
		}
		if hasExit(entry.dir) || alive(entry.run.PID) {
			continue
		}
		removeWorktree(entry.run.SourcePath, entry.run.WorktreePath)
	}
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
		StartedAt:  run.StartedAt,
	}
	sessionID, eventsLog, err := parseEvents(filepath.Join(runDir, "events.jsonl"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	view.SessionID = sessionID
	stderr, _ := os.ReadFile(filepath.Join(runDir, "stderr.log"))
	view.Log = tail(eventsLog+string(stderr), maxLogTail)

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
	if alive(run.PID) {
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

func alive(pid int) bool {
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

	var sessionID string
	var log strings.Builder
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
			line = []byte(strings.TrimSpace(string(line)))
			var event struct {
				Type     string `json:"type"`
				ThreadID string `json:"thread_id"`
				Message  string `json:"message"`
				Item     struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"item"`
			}
			if len(line) <= maxLogLine && json.Unmarshal(line, &event) == nil {
				switch {
				case event.Type == "thread.started" && sessionID == "":
					sessionID = event.ThreadID
				case event.Type == "item.completed" && event.Item.Type == "agent_message":
					log.WriteString(event.Item.Text)
					log.WriteByte('\n')
				case event.Type == "error":
					log.WriteString(event.Message)
					log.WriteByte('\n')
				}
			}
		}
		if readErr != nil {
			break
		}
	}
	return sessionID, log.String(), nil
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
		return "", errors.New(detail)
	}
	return strings.TrimSpace(string(out)), nil
}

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
