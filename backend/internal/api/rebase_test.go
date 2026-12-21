package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/rebase"
)

func TestGetRebaseRunReturnsRunOrNull(t *testing.T) {
	server := NewServer(config.Default(), nil, nil, nil, nil, nil, nil, nil, testToken, nil)
	server.rebaseDir = t.TempDir()
	handler := server.Handler()

	recorder := serve(handler, http.MethodGet, "/pr/Acme/Web/1/rebase-run", "")
	if recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), `"run":null`) {
		t.Fatalf("empty get = %d %s", recorder.Code, recorder.Body)
	}

	dir := filepath.Join(server.rebaseDir, "rb-test")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	run := rebase.Run{
		RunID: "rb-test", Owner: "Acme", Repo: "Web", Number: 1,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: "/tmp/source", WorktreePath: "/tmp/wt", PID: os.Getpid(),
		StartedAt: time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC),
	}
	data, _ := json.Marshal(run)
	if err := os.WriteFile(filepath.Join(dir, "run.json"), data, 0o600); err != nil {
		t.Fatal(err)
	}
	recorder = serve(handler, http.MethodGet, "/pr/acme/web/1/rebase-run", "")
	if recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), `"status":"running"`) {
		t.Fatalf("get = %d %s", recorder.Code, recorder.Body)
	}
}

func rebaseInputFor(owner, repo string, number int, headSHA string) *rebaseInput {
	in := &rebaseInput{}
	in.Owner = owner
	in.Repo = repo
	in.Number = number
	in.Body.HeadSHA = headSHA
	return in
}

func TestCanRebase(t *testing.T) {
	base := github.PR{
		Number: 1, Repo: "Acme/Web", HeadRepo: "Acme/Web", State: "open",
		Author: "viewer", ViewerLogin: "viewer", Branch: "feature",
		BaseBranch: "main", HeadSHA: "abc1234", Mergeable: "conflicting",
	}
	tests := []struct {
		name   string
		mutate func(*github.PR)
		in     *rebaseInput
		want   bool
	}{
		{name: "mergeable conflict", mutate: func(*github.PR) {}, in: rebaseInputFor("Acme", "Web", 1, "abc1234"), want: true},
		{name: "dirty merge state", mutate: func(pr *github.PR) {
			pr.Mergeable = "unknown"
			pr.MergeStateStatus = "dirty"
		}, in: rebaseInputFor("Acme", "Web", 1, "abc1234"), want: true},
		{name: "fork head", mutate: func(pr *github.PR) { pr.HeadRepo = "Fork/Web" }, in: rebaseInputFor("Acme", "Web", 1, "abc1234")},
		{name: "not author", mutate: func(pr *github.PR) { pr.ViewerLogin = "other" }, in: rebaseInputFor("Acme", "Web", 1, "abc1234")},
		{name: "missing viewer", mutate: func(pr *github.PR) { pr.ViewerLogin = "" }, in: rebaseInputFor("Acme", "Web", 1, "abc1234")},
		{name: "head moved", mutate: func(*github.PR) {}, in: rebaseInputFor("Acme", "Web", 1, "def5678")},
		{name: "closed", mutate: func(pr *github.PR) { pr.State = "closed" }, in: rebaseInputFor("Acme", "Web", 1, "abc1234")},
		{name: "merged", mutate: func(pr *github.PR) { pr.State = "merged" }, in: rebaseInputFor("Acme", "Web", 1, "abc1234")},
		{name: "clean", mutate: func(pr *github.PR) { pr.Mergeable = "mergeable" }, in: rebaseInputFor("Acme", "Web", 1, "abc1234")},
		{name: "repo mismatch", mutate: func(*github.PR) {}, in: rebaseInputFor("Acme", "Other", 1, "abc1234")},
		{name: "number mismatch", mutate: func(*github.PR) {}, in: rebaseInputFor("Acme", "Web", 2, "abc1234")},
		{name: "missing branch", mutate: func(pr *github.PR) { pr.Branch = "" }, in: rebaseInputFor("Acme", "Web", 1, "abc1234")},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			pr := base
			test.mutate(&pr)
			if got := canRebase(pr, test.in.Owner+"/"+test.in.Repo, test.in); got != test.want {
				t.Fatalf("canRebase = %v, want %v", got, test.want)
			}
		})
	}
}

func TestStartRebaseRunSuccessAndMovedHead(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	base := t.TempDir()
	origin := filepath.Join(base, "origin.git")
	clone := filepath.Join(base, "clone")
	rebaseGit := func(dir string, args ...string) string {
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
	rebaseGit(base, "init", "--bare", "--initial-branch=main", origin)
	rebaseGit(base, "clone", origin, clone)
	rebaseGit(clone, "config", "user.email", "test@example.com")
	rebaseGit(clone, "config", "user.name", "Test")
	rebaseGit(clone, "config", "commit.gpgsign", "false")
	rebaseGit(clone, "config", "tag.gpgsign", "false")
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(clone, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("README.md", "base\n")
	rebaseGit(clone, "add", ".")
	rebaseGit(clone, "commit", "-m", "base")
	rebaseGit(clone, "push", "origin", "main")
	rebaseGit(clone, "checkout", "-b", "feature")
	write("README.md", "feature\n")
	rebaseGit(clone, "commit", "-am", "feature")
	head := rebaseGit(clone, "rev-parse", "HEAD")
	rebaseGit(clone, "push", "origin", "feature")

	bin := t.TempDir()
	script := "#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"thread.started\",\"thread_id\":\"s\"}'\nexit 0\n"
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))

	providerHead := head
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"data":{"viewer":{"login":"viewer"},"repository":{"pullRequest":{"number":1,"state":"OPEN","title":"t","url":"u","author":{"login":"viewer"},"repository":{"nameWithOwner":"Acme/Web"},"headRepository":{"nameWithOwner":"Acme/Web"},"headRefName":"feature","headRefOid":%q,"baseRefName":"main","mergeable":"CONFLICTING","mergeStateStatus":"DIRTY"}}}}`, providerHead)
	}))
	defer provider.Close()

	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "Acme", Name: "Web", Path: clone}}
	server := NewServer(cfg, cache.New(t.TempDir()), github.NewClientWithBaseURL("test", provider.URL+"/graphql", provider.URL), nil, nil, nil, nil, nil, testToken, nil)
	server.rebaseDir = filepath.Join(base, "rebase-runs")
	handler := server.Handler()

	recorder := serve(handler, http.MethodPost, "/pr/Acme/Web/1/rebase-run", `{"headSHA":"`+head+`"}`)
	if recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), `"status":"running"`) ||
		!strings.Contains(recorder.Body.String(), `"headSHA":"`+head+`"`) {
		t.Fatalf("start = %d %s", recorder.Code, recorder.Body)
	}
	var started struct {
		Run struct {
			RunID string `json:"runID"`
		} `json:"run"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &started); err != nil {
		t.Fatal(err)
	}
	runDir := filepath.Join(server.rebaseDir, started.Run.RunID)
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(filepath.Join(runDir, "exit")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s/exit", runDir)
		}
		time.Sleep(20 * time.Millisecond)
	}

	moved := strings.Repeat("b", 40)
	providerHead = moved
	recorder = serve(handler, http.MethodPost, "/pr/Acme/Web/1/rebase-run", `{"headSHA":"`+moved+`"}`)
	if recorder.Code != http.StatusConflict || !strings.Contains(recorder.Body.String(), "head changed") {
		t.Fatalf("moved head = %d %s", recorder.Code, recorder.Body)
	}
}

func TestStartRebaseRunRejections(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	repoPath := t.TempDir()
	if out, err := exec.Command("git", "-C", repoPath, "init").CombinedOutput(); err != nil {
		t.Fatalf("git init: %v %s", err, out)
	}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"data":{"viewer":{"login":"viewer"},"repository":{"pullRequest":{"number":1,"state":"CLOSED","title":"t","url":"u","author":{"login":"viewer"},"repository":{"nameWithOwner":"Acme/Web"},"headRepository":{"nameWithOwner":"Acme/Web"},"headRefName":"feature","headRefOid":"abc1234","baseRefName":"main","mergeable":"CONFLICTING"}}}}`)
	}))
	defer provider.Close()

	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "Acme", Name: "Web", Path: repoPath}}
	server := NewServer(cfg, cache.New(t.TempDir()), github.NewClientWithBaseURL("test", provider.URL+"/graphql", provider.URL), nil, nil, nil, nil, nil, testToken, nil)
	server.rebaseDir = t.TempDir()
	handler := server.Handler()

	recorder := serve(handler, http.MethodPost, "/pr/Nope/Repo/1/rebase-run", `{"headSHA":"abc1234"}`)
	if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), `"repo_not_configured"`) {
		t.Fatalf("untracked = %d %s", recorder.Code, recorder.Body)
	}

	noPath := config.Default()
	noPath.Repos = []config.Repo{{Owner: "Acme", Name: "Web", Path: filepath.Join(t.TempDir(), "missing")}}
	server.cfg = noPath
	recorder = serve(handler, http.MethodPost, "/pr/Acme/Web/1/rebase-run", `{"headSHA":"abc1234"}`)
	if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), `"repo_not_configured"`) {
		t.Fatalf("missing path = %d %s", recorder.Code, recorder.Body)
	}

	server.cfg = cfg
	liveDir := filepath.Join(server.rebaseDir, "rb-live")
	if err := os.MkdirAll(liveDir, 0o700); err != nil {
		t.Fatal(err)
	}
	live := rebase.Run{
		RunID: "rb-live", Owner: "Acme", Repo: "Web", Number: 1,
		Branch: "feature", BaseBranch: "main", HeadSHA: "abc1234",
		SourcePath: repoPath, WorktreePath: "/tmp/wt", PID: os.Getpid(),
		StartedAt: time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC),
	}
	data, _ := json.Marshal(live)
	if err := os.WriteFile(filepath.Join(liveDir, "run.json"), data, 0o600); err != nil {
		t.Fatal(err)
	}
	recorder = serve(handler, http.MethodPost, "/pr/Acme/Web/1/rebase-run", `{"headSHA":"abc1234"}`)
	if recorder.Code != http.StatusConflict || !strings.Contains(recorder.Body.String(), "already running") {
		t.Fatalf("active = %d %s", recorder.Code, recorder.Body)
	}

	// A live run for PR #2 must not block PR #1, which reaches eligibility
	// and is rejected because the fake PR is closed.
	otherDir := filepath.Join(server.rebaseDir, "rb-other")
	if err := os.MkdirAll(otherDir, 0o700); err != nil {
		t.Fatal(err)
	}
	other := live
	other.RunID = "rb-other"
	other.Number = 2
	data, _ = json.Marshal(other)
	if err := os.WriteFile(filepath.Join(otherDir, "run.json"), data, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(liveDir, "run.json")); err != nil {
		t.Fatal(err)
	}
	recorder = serve(handler, http.MethodPost, "/pr/Acme/Web/1/rebase-run", `{"headSHA":"abc1234"}`)
	if recorder.Code != http.StatusConflict || !strings.Contains(recorder.Body.String(), "Refresh the PR") {
		t.Fatalf("eligibility = %d %s", recorder.Code, recorder.Body)
	}
}
