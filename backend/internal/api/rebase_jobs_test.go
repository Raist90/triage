package api

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/github"
)

func TestRebaseLifecycle(t *testing.T) {
	dir := t.TempDir()
	if err := exec.Command("git", "init", "-q", dir).Run(); err != nil {
		t.Fatal(err)
	}
	var head atomic.Value
	head.Store("old")
	var calls atomic.Int32
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		fmt.Fprintf(w, `{"data":{"viewer":{"login":"me"},"repository":{"pullRequest":{"number":1,"state":"OPEN","isDraft":true,"mergeable":"CONFLICTING","headRefOid":%q,"headRefName":"feature","baseRefName":"release/2.x","author":{"login":"me"},"repository":{"nameWithOwner":"o/r"},"headRepository":{"nameWithOwner":"o/r"}}}}}`, head.Load())
	}))
	defer gh.Close()
	cfg := config.Default()
	cfg.Source = filepath.Join(dir, "config.json")
	cfg.Repos = []config.Repo{{Owner: "o", Name: "r", Path: dir}}
	s := NewServer(cfg, cache.New(t.TempDir()), github.NewClientWithBaseURL("test", gh.URL, gh.URL), nil, nil, nil, nil, nil, testToken, nil)
	defer s.StopRebase()
	h := s.Handler()
	req := func(method, path, body string, status int) string {
		t.Helper()
		res := serve(h, method, path, body)
		if res.Code != status || strings.Contains(res.Body.String(), "private-value") {
			t.Fatalf("%s %d: %s", path, res.Code, res.Body.String())
		}
		return res.Body.String()
	}
	const start = "/pr/o/r/1/rebase-jobs"
	const body = `{"expectedHeadSHA":"old"}`
	req("POST", start, body, 400)
	req("POST", "/runner", `{"executable":"/bin/sh","args":["-c","cat; while [ ! -f done ]; do sleep 0.02; done"],"env":{"TEST":"private-value"}}`, 200)
	req("GET", "/runner", "", 200)
	req("POST", start, `{"expectedHeadSHA":"stale"}`, 409)
	req("POST", start, body, 200)
	req("POST", start, body, 409)
	if err := os.WriteFile(filepath.Join(dir, "done"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	wait := func(status string) string {
		select {
		case <-s.rebases.done:
		case <-time.After(5 * time.Second):
			t.Fatal("runner timed out")
		}
		out := req("GET", "/rebase-job", "", 200)
		if !strings.Contains(out, status) {
			t.Fatal(out)
		}
		return out
	}
	out := wait("unconfirmed")
	for _, want := range []string{"o/r#1", "release/2.x", "force-with-lease", "feature"} {
		if !strings.Contains(out, want) {
			t.Fatal(out)
		}
	}
	head.Store("new")
	if out := req("POST", "/rebase-job/check", "", 200); !strings.Contains(out, "updated") {
		t.Fatal(out)
	}
	req("POST", "/runner", `{"executable":"/bin/false","args":[],"env":{}}`, 200)
	before := calls.Load()
	req("POST", start, `{"expectedHeadSHA":"new"}`, 200)
	wait("failed")
	if calls.Load() != before+2 {
		t.Fatal("expected live checks at launch and failure")
	}
	req("DELETE", "/runner", "", 200)
	req("POST", start, body, 400)
}

func TestRebaseEligibility(t *testing.T) {
	in := &rebaseInput{PRPath: PRPath{RepoPath: RepoPath{Owner: "o", Repo: "r"}, Number: 1}}
	in.Body.ExpectedHeadSHA = "abc"
	p := github.PR{Number: 1, Repo: "o/r", HeadRepo: "O/R", HeadSHA: "abc", Branch: "feature", BaseBranch: "main", Author: "me", ViewerLogin: "ME", State: "open", MergeStateStatus: "dirty"}
	if !eligibleForRebase(p, in) {
		t.Fatal("dirty PR")
	}
	for _, change := range []func(*github.PR){
		func(p *github.PR) { p.IsCrossRepository = true },
		func(p *github.PR) { p.HeadRepo = "fork/r" },
		func(p *github.PR) { p.State = "merged" },
		func(p *github.PR) { p.Author = "other" },
		func(p *github.PR) { p.MergeStateStatus = "unknown" },
	} {
		q := p
		change(&q)
		if eligibleForRebase(q, in) {
			t.Errorf("accepted %+v", q)
		}
	}
}
