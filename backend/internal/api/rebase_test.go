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
