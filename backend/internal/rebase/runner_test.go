package rebase

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type fixture struct {
	source  string
	runs    string
	headSHA string
	base    string
	branch  string
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	base := t.TempDir()
	f := &fixture{
		source: filepath.Join(base, "source"),
		runs:   filepath.Join(base, "rebase-runs"),
		base:   "release/2.x",
		branch: "feature/conflict",
	}
	origin := filepath.Join(base, "origin.git")
	git(t, base, "init", "--bare", "--initial-branch=main", origin)
	git(t, base, "clone", origin, f.source)
	git(t, f.source, "config", "user.email", "test@example.com")
	git(t, f.source, "config", "user.name", "Test")
	git(t, f.source, "config", "commit.gpgsign", "false")
	git(t, f.source, "config", "tag.gpgsign", "false")

	writeFile(t, filepath.Join(f.source, "README.md"), "base\n")
	git(t, f.source, "add", ".")
	git(t, f.source, "commit", "-m", "base")
	mainSHA := git(t, f.source, "rev-parse", "HEAD")
	git(t, f.source, "push", "origin", "main")
	git(t, f.source, "checkout", "-b", f.base)
	writeFile(t, filepath.Join(f.source, "README.md"), "release\n")
	git(t, f.source, "commit", "-am", "release")
	git(t, f.source, "push", "origin", f.base)
	git(t, f.source, "checkout", "-b", f.branch, mainSHA)
	writeFile(t, filepath.Join(f.source, "README.md"), "feature\n")
	git(t, f.source, "commit", "-am", "feature")
	f.headSHA = git(t, f.source, "rev-parse", "HEAD")
	git(t, f.source, "push", "origin", f.branch)
	git(t, f.source, "checkout", "main")
	return f
}

func (f *fixture) start(t *testing.T) *View {
	t.Helper()
	view, err := Start(context.Background(), StartInput{
		RunsDir:    f.runs,
		SourcePath: f.source,
		Owner:      "acme",
		Repo:       "widget",
		Number:     7,
		Branch:     f.branch,
		BaseBranch: f.base,
		HeadSHA:    f.headSHA,
	})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	return view
}

func TestStartRunsWrapperAndRemovesWorktree(t *testing.T) {
	f := newFixture(t)
	bin := t.TempDir()
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	t.Setenv("GITHUB_TOKEN", "sidecar-secret")
	t.Setenv("LINEAR_API_KEY", "sidecar-secret")
	t.Setenv("TRIAGE_TOKEN", "sidecar-secret")
	script := `#!/bin/sh
set -eu
[ -z "${GITHUB_TOKEN-}${LINEAR_API_KEY-}${TRIAGE_TOKEN-}" ]
printf '%s' "$*" > args.received
pwd > cwd.received
env > env.received
cat > prompt.received
printf '%s\n' '{"type":"thread.started","thread_id":"test-session"}'
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"Rebase result"}}'
printf '%s\n' '{"type":"error","message":"Runner warning"}'
printf '%s\n' 'Runner diagnostic' >&2
exit 0
`
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	view := f.start(t)
	if view.Status != "running" {
		t.Fatalf("start status = %q, want running", view.Status)
	}
	runDir := filepath.Join(f.runs, view.RunID)
	waitForExit(t, runDir)

	latest, err := Latest(f.runs, "acme", "widget", 7)
	if err != nil || latest == nil {
		t.Fatalf("Latest = %v, %v", latest, err)
	}
	if latest.Status != "succeeded" || latest.ExitCode != nil {
		t.Fatalf("latest = %+v", latest)
	}
	if latest.SessionID != "test-session" {
		t.Fatalf("sessionID = %q", latest.SessionID)
	}
	for _, want := range []string{"Rebase result", "Runner warning", "Runner diagnostic"} {
		if !strings.Contains(latest.Log, want) {
			t.Fatalf("log = %q, want %q", latest.Log, want)
		}
	}

	args := readFile(t, filepath.Join(runDir, "args.received"))
	if args != `exec --model gpt-6.2-sol --json --sandbox danger-full-access -c approval_policy="never" -` {
		t.Fatalf("args = %q", args)
	}
	gotPrompt := readFile(t, filepath.Join(runDir, "prompt.received"))
	wantPrompt := readFile(t, filepath.Join(runDir, "prompt.txt"))
	if gotPrompt != wantPrompt || !strings.Contains(gotPrompt, f.headSHA) ||
		!strings.Contains(gotPrompt, f.branch) || !strings.Contains(gotPrompt, f.base) {
		t.Fatalf("prompt = %q, want file %q", gotPrompt, wantPrompt)
	}
	cwd := strings.TrimSpace(readFile(t, filepath.Join(runDir, "cwd.received")))
	resolvedCWD, cwdErr := filepath.EvalSymlinks(cwd)
	resolvedRunDir, runDirErr := filepath.EvalSymlinks(runDir)
	if cwdErr != nil || runDirErr != nil || resolvedCWD != resolvedRunDir {
		t.Fatalf("cwd = %q, want %q (errors %v, %v)", cwd, runDir, cwdErr, runDirErr)
	}
	for _, secret := range []string{"sidecar-secret"} {
		if strings.Contains(readFile(t, filepath.Join(runDir, "env.received")), secret) {
			t.Fatal("sidecar secret inherited by the runner")
		}
	}

	var run Run
	if err := json.Unmarshal([]byte(readFile(t, filepath.Join(runDir, "run.json"))), &run); err != nil {
		t.Fatal(err)
	}
	assertWorktreeRemoved(t, f.source, run.WorktreePath)
}

func TestStartRecordsFailedExitAndRemovesWorktree(t *testing.T) {
	f := newFixture(t)
	bin := t.TempDir()
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	script := "#!/bin/sh\ncat >/dev/null\nexit 7\n"
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	view := f.start(t)
	runDir := filepath.Join(f.runs, view.RunID)
	waitForExit(t, runDir)
	latest, err := Latest(f.runs, "acme", "widget", 7)
	if err != nil || latest == nil {
		t.Fatalf("Latest = %v, %v", latest, err)
	}
	if latest.Status != "failed" || latest.ExitCode == nil || *latest.ExitCode != 7 {
		t.Fatalf("latest = %+v, exit = %v", latest, latest.ExitCode)
	}
	var run Run
	if err := json.Unmarshal([]byte(readFile(t, filepath.Join(runDir, "run.json"))), &run); err != nil {
		t.Fatal(err)
	}
	assertWorktreeRemoved(t, f.source, run.WorktreePath)
}

func TestLatestAndActiveLiveness(t *testing.T) {
	runsDir := t.TempDir()
	liveDir := filepath.Join(runsDir, "rb-live")
	writeRunFixture(t, liveDir, Run{
		RunID: "rb-live", Owner: "acme", Repo: "widget", Number: 1,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/wt", PID: os.Getpid(),
		StartedAt: time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC),
	})
	if !Active(runsDir, "acme", "widget", 1) {
		t.Fatal("live run is not active")
	}
	if Active(runsDir, "acme", "widget", 2) {
		t.Fatal("another PR must not be active")
	}
	view, err := Latest(runsDir, "acme", "widget", 1)
	if err != nil || view == nil || view.Status != "running" {
		t.Fatalf("Latest live = %+v, %v", view, err)
	}
	if err := os.WriteFile(filepath.Join(liveDir, "exit"), []byte("0\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if Active(runsDir, "acme", "widget", 1) {
		t.Fatal("finished run is active")
	}

	dead := exec.Command("sleep", "0.01")
	if err := dead.Run(); err != nil || dead.Process == nil {
		t.Fatalf("sleep: %v", err)
	}
	deadDir := filepath.Join(runsDir, "rb-lost")
	writeRunFixture(t, deadDir, Run{
		RunID: "rb-lost", Owner: "acme", Repo: "widget", Number: 1,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/wt", PID: dead.Process.Pid,
		StartedAt: time.Date(2026, 12, 21, 11, 0, 0, 0, time.UTC),
	})
	view, err = Latest(runsDir, "acme", "widget", 1)
	if err != nil || view == nil || view.Status != "lost" || view.RunID != "rb-lost" {
		t.Fatalf("Latest dead = %+v, %v", view, err)
	}
	if Active(runsDir, "acme", "widget", 1) {
		t.Fatal("dead run without exit is active")
	}
}

func TestSweepRemovesDeadRunWorktree(t *testing.T) {
	f := newFixture(t)
	worktreePath := filepath.Join(WorktreesRoot(f.runs), "rebase-rb-dead")
	git(t, f.source, "worktree", "add", "--detach", worktreePath, f.headSHA)
	runDir := filepath.Join(f.runs, "rb-dead")
	writeRunFixture(t, runDir, Run{
		RunID: "rb-dead", Owner: "acme", Repo: "widget", Number: 7,
		Branch: f.branch, BaseBranch: f.base, HeadSHA: f.headSHA,
		SourcePath: f.source, WorktreePath: worktreePath, PID: 99999999,
		StartedAt: time.Now().UTC(),
	})
	Sweep(f.runs, f.source)
	assertWorktreeRemoved(t, f.source, worktreePath)
	if _, err := os.Stat(runDir); err != nil {
		t.Fatalf("run directory removed by sweep: %v", err)
	}
	view, err := Latest(f.runs, "acme", "widget", 7)
	if err != nil || view == nil || view.Status != "lost" {
		t.Fatalf("Latest after sweep = %+v, %v", view, err)
	}
}

func waitForExit(t *testing.T, runDir string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(filepath.Join(runDir, "exit")); err == nil {
			// Let the wrapper leave the shell, even though exit is written last.
			time.Sleep(50 * time.Millisecond)
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s/exit", runDir)
}

func assertWorktreeRemoved(t *testing.T, source, worktreePath string) {
	t.Helper()
	if _, err := os.Stat(worktreePath); !os.IsNotExist(err) {
		t.Fatalf("worktree path %s still exists (err %v)", worktreePath, err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		list := git(t, source, "worktree", "list", "--porcelain")
		if !strings.Contains(list, worktreePath) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("worktree %s still registered:\n%s", worktreePath, git(t, source, "worktree", "list", "--porcelain"))
}

func writeRunFixture(t *testing.T, dir string, run Run) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(run)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "run.json"), data, 0o600); err != nil {
		t.Fatal(err)
	}
}

func git(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return strings.TrimSpace(string(out))
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	return string(data)
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func TestStartRejectsActiveRun(t *testing.T) {
	runsDir := t.TempDir()
	writeRunFixture(t, filepath.Join(runsDir, "rb-live"), Run{
		RunID: "rb-live", Owner: "acme", Repo: "widget", Number: 7,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/wt", PID: os.Getpid(),
		StartedAt: time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC),
	})
	_, err := Start(context.Background(), StartInput{
		RunsDir: runsDir, SourcePath: "/tmp/source", Owner: "acme", Repo: "widget",
		Number: 7, Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
	})
	var typed *Error
	if !errors.As(err, &typed) || typed.Code != CodeAlreadyRunning {
		t.Fatalf("Start active error = %v, want %s", err, CodeAlreadyRunning)
	}
}

func TestSweepPrunesOlderFinishedRunsAndKeepsNewest(t *testing.T) {
	runsDir := t.TempDir()
	older := filepath.Join(runsDir, "rb-old")
	newer := filepath.Join(runsDir, "rb-new")
	writeRunFixture(t, older, Run{
		RunID: "rb-old", Owner: "acme", Repo: "widget", Number: 7,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/missing-old", PID: 99999999,
		StartedAt: time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC),
	})
	writeRunFixture(t, newer, Run{
		RunID: "rb-new", Owner: "acme", Repo: "widget", Number: 7,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/missing-new", PID: 99999999,
		StartedAt: time.Date(2026, 12, 21, 11, 0, 0, 0, time.UTC),
	})
	for _, dir := range []string{older, newer} {
		if err := os.WriteFile(filepath.Join(dir, "exit"), []byte("0\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	Sweep(runsDir, "/tmp/source")
	if _, err := os.Stat(older); !os.IsNotExist(err) {
		t.Fatalf("older run survived sweep: %v", err)
	}
	if _, err := os.Stat(newer); err != nil {
		t.Fatalf("newest run removed by sweep: %v", err)
	}
}

func TestClearRemovesFinishedRunsOnly(t *testing.T) {
	runsDir := t.TempDir()
	finished := filepath.Join(runsDir, "rb-done")
	lost := filepath.Join(runsDir, "rb-lost")
	live := filepath.Join(runsDir, "rb-live")
	writeRunFixture(t, finished, Run{
		RunID: "rb-done", Owner: "acme", Repo: "widget", Number: 7,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/missing-done", PID: 99999999,
		StartedAt: time.Now().UTC(),
	})
	if err := os.WriteFile(filepath.Join(finished, "exit"), []byte("0\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	writeRunFixture(t, lost, Run{
		RunID: "rb-lost", Owner: "acme", Repo: "widget", Number: 8,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/missing-lost", PID: 99999999,
		StartedAt: time.Now().UTC(),
	})
	writeRunFixture(t, live, Run{
		RunID: "rb-live", Owner: "acme", Repo: "widget", Number: 9,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/missing-live", PID: os.Getpid(),
		StartedAt: time.Now().UTC(),
	})
	removed, err := Clear(runsDir)
	if err != nil || removed != 2 {
		t.Fatalf("Clear = %d, %v; want 2, nil", removed, err)
	}
	for _, dir := range []string{finished, lost} {
		if _, err := os.Stat(dir); !os.IsNotExist(err) {
			t.Fatalf("%s survived Clear: %v", dir, err)
		}
	}
	if _, err := os.Stat(live); err != nil {
		t.Fatalf("live run removed by Clear: %v", err)
	}
}

func TestFirstLineRedactsCredentialsAndLimitsLength(t *testing.T) {
	got := firstLine("fatal: unable to access 'https://user:secret@example.com/repo.git'\nsecond line")
	want := "fatal: unable to access 'https://***@example.com/repo.git'"
	if got != want {
		t.Fatalf("firstLine redaction = %q, want %q", got, want)
	}
	long := firstLine(strings.Repeat("x", maxMessageSize+50))
	if len(long) != maxMessageSize {
		t.Fatalf("firstLine length = %d, want %d", len(long), maxMessageSize)
	}
}

func TestParseEventsDropsOverlongLinesAndKeepsSubsequentEvents(t *testing.T) {
	path := filepath.Join(t.TempDir(), "events.jsonl")
	content := strings.Join([]string{
		`{"type":"thread.started","thread_id":"session-1"}`,
		`{"type":"item.completed","item":{"type":"agent_message","text":"` + strings.Repeat("x", maxLogLine+100) + `"}}`,
		`{"type":"item.completed","item":{"type":"agent_message","text":"after overlong"}}`,
		`{"type":"error","message":"unterminated"}`,
	}, "\n")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	session, log, err := parseEvents(path)
	if err != nil {
		t.Fatalf("parseEvents: %v", err)
	}
	if session != "session-1" {
		t.Fatalf("session = %q", session)
	}
	if !strings.Contains(log, "after overlong") || !strings.Contains(log, "unterminated") {
		t.Fatalf("log = %q", log)
	}
}

func TestStartLockTracksWrapperLiveness(t *testing.T) {
	f := newFixture(t)
	bin := t.TempDir()
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	script := "#!/bin/sh\ncat >/dev/null\nsleep 0.3\nexit 0\n"
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	view := f.start(t)
	if !Active(f.runs, "acme", "widget", 7) {
		t.Fatal("run is not active while wrapper holds the lock")
	}
	runDir := filepath.Join(f.runs, view.RunID)
	waitForExit(t, runDir)
	deadline := time.Now().Add(2 * time.Second)
	for Active(f.runs, "acme", "widget", 7) {
		if time.Now().After(deadline) {
			t.Fatal("run stayed active after wrapper exited")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestGitOutputPreservesContextError(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := gitOutput(ctx, t.TempDir(), "status")
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("gitOutput error = %v, want context.Canceled", err)
	}
}
