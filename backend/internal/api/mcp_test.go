package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/briefstore"
	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/contextstore"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/review"
	"github.com/Raist90/triage/backend/internal/worktree"
)

const (
	testHeadSHA = "cccccccccccccccccccccccccccccccccccccccc"
	testBaseSHA = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

type fakeProvider struct {
	head        string
	title       string
	graphqlHit  atomic.Int32
	diff        string
	description string
	server      *httptest.Server
}

func newFakeProvider(t *testing.T, head string, diff string) *fakeProvider {
	t.Helper()
	fp := &fakeProvider{head: head, diff: diff, title: "Test PR"}
	fp.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/pulls/") {
			w.Header().Set("ETag", `"diff-1"`)
			_, _ = io.WriteString(w, fp.diff)
			return
		}
		fp.graphqlHit.Add(1)
		var req struct {
			Query string `json:"query"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "application/json")
		title := fp.title
		if title == "" {
			title = "Test PR"
		}
		if strings.Contains(req.Query, "search(") {
			fmt.Fprintf(w, `{"data":{"viewer":{"login":"viewer"},"r0":{"nodes":[{"__typename":"PullRequest","number":1,"title":%q,"url":"https://github.com/acme/web/pull/1","updatedAt":"2026-06-15T10:00:00Z","isDraft":false,"state":"OPEN","headRefName":"feat","headRefOid":%q,"reviewDecision":"","additions":1,"deletions":0,"changedFiles":1,"author":{"login":"author"},"repository":{"nameWithOwner":"acme/web"},"commits":{"totalCount":1,"nodes":[]},"reviewRequests":{"nodes":[]}}]}}}`, title, fp.head)
			return
		}
		body := fp.description
		if body == "" {
			body = "PR description body"
		}
		fmt.Fprintf(w, `{"data":{"viewer":{"login":"viewer"},"repository":{"pullRequest":{"number":1,"title":%q,"url":"https://github.com/acme/web/pull/1","body":%q,"state":"OPEN","isDraft":false,"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","headRefName":"feat","headRefOid":%q,"baseRefName":"main","reviewDecision":"","createdAt":"2026-06-15T09:00:00Z","updatedAt":"2026-06-15T10:00:00Z","additions":1,"deletions":0,"changedFiles":1,"author":{"login":"author"},"repository":{"nameWithOwner":"acme/web","squashMergeAllowed":true},"commits":{"totalCount":1,"nodes":[]},"comments":{"nodes":[]},"reviews":{"nodes":[]},"pendingReviews":{"nodes":[]},"reviewThreads":{"nodes":[]}}}}}`, title, body, fp.head)
	}))
	t.Cleanup(fp.server.Close)
	return fp
}

type testAPI struct {
	server     *Server
	store      *actions.Store
	context    *contextstore.Store
	repo       config.Repo
	work       string
	root       string
	briefs     *briefstore.Store
	briefDir   string
	contextDir string
	head       string
	provider   *fakeProvider
}

func newTestAPI(t *testing.T) *testAPI {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	base := t.TempDir()
	origin := filepath.Join(base, "origin.git")
	clone := filepath.Join(base, "clone")
	git := func(dir string, args ...string) string {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v in %s: %v\n%s", args, dir, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	write := func(path, body string) {
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	git(base, "init", "--bare", "--initial-branch=main", origin)
	git(base, "clone", origin, clone)
	git(clone, "config", "user.email", "test@example.com")
	git(clone, "config", "user.name", "Test")
	git(clone, "config", "commit.gpgsign", "false")
	write(filepath.Join(clone, "README.md"), "base\n")
	write(filepath.Join(clone, "AGENTS.md"), "Always write small functions.\n")
	if err := os.MkdirAll(filepath.Join(clone, ".skills", "actions"), 0o700); err != nil {
		t.Fatal(err)
	}
	write(filepath.Join(clone, ".skills", "actions", "SKILL.md"), "# Actions rules\n\nSubagents never call Triage write tools.\n")
	git(clone, "add", ".")
	git(clone, "commit", "-m", "base")
	git(clone, "push", "origin", "main")
	write(filepath.Join(clone, "README.md"), "head\n")
	git(clone, "add", ".")
	git(clone, "commit", "-m", "head")
	head := git(clone, "rev-parse", "HEAD")
	git(clone, "push", "origin", head+":refs/pull/1/head")

	diff := "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-base\n+head\n"
	provider := newFakeProvider(t, head, diff)

	cacheDir := filepath.Join(base, "cache")
	c := cache.New(cacheDir)
	artifactDir := filepath.Join(base, "artifacts")
	artifacts := actions.NewStore(artifactDir)
	contextDir := filepath.Join(base, "context")
	contexts := contextstore.NewStore(contextDir)
	root := filepath.Join(base, "worktrees")
	worktrees := worktree.New(root, nil)
	briefDir := filepath.Join(base, "briefs")
	briefs := briefstore.New(briefDir)

	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "acme", Name: "web", Path: clone}}
	gh := github.NewClientWithBaseURL("test", provider.server.URL+"/graphql", provider.server.URL)
	server := NewServer(cfg, c, gh, artifacts, contexts, nil, briefs, worktrees, "token", nil)
	return &testAPI{server: server, store: artifacts, context: contexts, repo: cfg.Repos[0], work: clone, root: root, briefs: briefs, briefDir: briefDir, contextDir: contextDir, head: head, provider: provider}
}

func callTool(t *testing.T, service *mcp.Service, name string, args any) (map[string]any, bool) {
	t.Helper()
	payload, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "tools/call",
		"params":  map[string]any{"name": name, "arguments": args},
	})
	raw, respond := service.Handle(context.Background(), payload)
	if !respond {
		t.Fatal("tool call did not respond")
	}
	var frame struct {
		Result struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
			IsError bool `json:"isError"`
		} `json:"result"`
		Error any `json:"error"`
	}
	if err := json.Unmarshal(raw, &frame); err != nil {
		t.Fatalf("decode frame: %v (%s)", err, raw)
	}
	if frame.Error != nil {
		t.Fatalf("rpc error: %v", frame.Error)
	}
	var out map[string]any
	if len(frame.Result.Content) > 0 {
		if err := json.Unmarshal([]byte(frame.Result.Content[0].Text), &out); err != nil {
			t.Fatalf("decode tool text: %v (%s)", err, frame.Result.Content[0].Text)
		}
	}
	return out, frame.Result.IsError
}

func toolErrorCode(t *testing.T, out map[string]any) string {
	t.Helper()
	errObj, ok := out["error"].(map[string]any)
	if !ok {
		t.Fatalf("tool result = %v, want error object", out)
	}
	code, _ := errObj["code"].(string)
	return code
}

func TestPRDetailReadsContextWithTrackedRepoCasing(t *testing.T) {
	api := newTestAPI(t)
	if _, err := api.context.Add("acme", "web", 1, contextstore.Input{
		Source: "note",
		Title:  "Casing",
		Body:   "Context survives URL casing differences.",
	}); err != nil {
		t.Fatal(err)
	}
	recorder := serveRequest(api.server.Handler(), "GET", "/pr/ACME/WEB/1", "", "Bearer token")
	if recorder.Code != 200 {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	var body struct {
		Context []contextstore.Entry `json:"context"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(body.Context) != 1 || body.Context[0].Title != "Casing" {
		t.Fatalf("context = %+v, want the stored entry", body.Context)
	}
}

func TestMCPListPRsReadsReviewStatusWithTrackedRepoCasing(t *testing.T) {
	api := newTestAPI(t)
	// GitHub's canonical spelling is acme/web, but the tracked config uses
	// different casing. Review status must read the artifact under the tracked
	// key, matching get_pr and save_review.
	api.server.cfg.Repos = []config.Repo{{Owner: "Acme", Name: "Web", Path: api.work}}
	if err := api.store.Put("Acme", "Web", 1, actions.Artifact{ActionID: "review", SHA: api.head, CreatedAt: time.Now().UTC(), Review: &review.Review{Findings: []review.Finding{}}}); err != nil {
		t.Fatal(err)
	}
	out, isErr := callTool(t, api.server.mcp, "list_prs", map[string]any{"repo": "acme/web"})
	if isErr {
		t.Fatalf("list_prs error = %v", out)
	}
	pr := out["prs"].([]any)[0].(map[string]any)
	if pr["triageReviewStatus"] != "current" {
		t.Fatalf("status = %v, want current", pr["triageReviewStatus"])
	}
}

func TestMCPListPRsAndGetPRCacheAndContext(t *testing.T) {
	api := newTestAPI(t)

	for _, tab := range []string{"", "review"} {
		out, isErr := callTool(t, api.server.mcp, "list_prs", map[string]any{"repo": "acme/web"})
		if isErr {
			t.Fatalf("list_prs error = %v", out)
		}
		prs := out["prs"].([]any)
		if len(prs) != 1 {
			t.Fatalf("prs = %v", prs)
		}
		pr := prs[0].(map[string]any)
		if pr["triageReviewStatus"] != "none" {
			t.Fatalf("status = %v, want none", pr["triageReviewStatus"])
		}
		if tab == "" {
			break
		}
	}
	if got := api.provider.graphqlHit.Load(); got != 1 {
		t.Fatalf("list_prs provider calls = %d, want 1 cache reuse", got)
	}

	// Current review status.
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: api.head, CreatedAt: time.Now().UTC(), Review: &review.Review{Findings: []review.Finding{}}}); err != nil {
		t.Fatal(err)
	}
	out, _ := callTool(t, api.server.mcp, "list_prs", map[string]any{"repo": "acme/web"})
	pr := out["prs"].([]any)[0].(map[string]any)
	if pr["triageReviewStatus"] != "current" {
		t.Fatalf("status = %v, want current", pr["triageReviewStatus"])
	}
	// Stale review status is computed per call from the stored artifact.
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: "oldsha", CreatedAt: time.Now().UTC().Add(time.Hour), Review: &review.Review{}}); err != nil {
		t.Fatal(err)
	}
	// Remove current artifact so latest is stale.
	_ = api.store.Delete("acme", "web", 1, api.head, "review")
	out, _ = callTool(t, api.server.mcp, "list_prs", map[string]any{"repo": "acme/web"})
	pr = out["prs"].([]any)[0].(map[string]any)
	if pr["triageReviewStatus"] != "stale" {
		t.Fatalf("status = %v, want stale", pr["triageReviewStatus"])
	}

	// get_pr: fallback description, then stored entries, explain flag.
	api.provider.graphqlHit.Store(0)
	callsBefore := api.provider.graphqlHit.Load()
	out, isErr := callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("get_pr error = %v", out)
	}
	ctx := out["context"].(map[string]any)
	if ctx["source"] != "pr_description" || ctx["fallback"] != true {
		t.Fatalf("context = %v", ctx)
	}
	if out["hasExplain"] != false {
		t.Fatalf("hasExplain = %v", out["hasExplain"])
	}
	// Second call reuses detail cache.
	_, _ = callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	if calls := api.provider.graphqlHit.Load() - callsBefore; calls != 1 {
		t.Fatalf("get_pr provider calls = %d, want 1", calls)
	}

	if _, err := api.context.Add("acme", "web", 1, contextstore.Input{Source: "linear", Title: "Context one", Body: "First"}); err != nil {
		t.Fatal(err)
	}
	if _, err := api.context.Add("acme", "web", 1, contextstore.Input{Source: "note", Title: "Context two", Body: "Second"}); err != nil {
		t.Fatal(err)
	}
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "explain", SHA: api.head, CreatedAt: time.Now().UTC(), Markdown: "answer"}); err != nil {
		t.Fatal(err)
	}
	out, _ = callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	ctx = out["context"].(map[string]any)
	if ctx["source"] != "entries" {
		t.Fatalf("context source = %v", ctx["source"])
	}
	entries := ctx["entries"].([]any)
	if len(entries) != 2 || entries[0].(map[string]any)["id"] != "C1" || entries[1].(map[string]any)["id"] != "C2" {
		t.Fatalf("entries = %v", entries)
	}
	if out["hasExplain"] != true {
		t.Fatalf("hasExplain = %v", out["hasExplain"])
	}
}

func TestMCPGetPRReviewSummaryCurrentAndStale(t *testing.T) {
	api := newTestAPI(t)
	current := actions.Artifact{
		ActionID:  "review",
		SHA:       api.head,
		CreatedAt: time.Now().UTC(),
		Origin:    "mcp",
		Signature: "Banana",
		Review: &review.Review{
			Verdict: review.Verdict{SafeToMerge: false, Summary: "Needs work."},
			Findings: []review.Finding{
				{ID: "F1", Severity: review.SeverityBlocking, Category: review.CategoryCorrectness, Title: "One", Claim: "c", File: "README.md", Line: 1, Anchored: true},
				{ID: "F2", Severity: review.SeverityWarning, Category: review.CategoryCorrectness, Title: "Two", Claim: "c", File: "README.md", Line: 1, Anchored: true},
			},
		},
	}
	if err := api.store.Put("acme", "web", 1, current); err != nil {
		t.Fatal(err)
	}
	out, isErr := callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("get_pr error = %v", out)
	}
	summary, ok := out["review"].(map[string]any)
	if !ok {
		t.Fatalf("get_pr review = %v, want summary", out["review"])
	}
	if summary["status"] != "current" || summary["sha"] != api.head || summary["origin"] != "mcp" || summary["signature"] != "Banana" {
		t.Fatalf("current review summary = %v", summary)
	}
	if int(summary["findingCount"].(float64)) != 2 {
		t.Fatalf("current findingCount = %v, want 2", summary["findingCount"])
	}
	verdict := summary["verdict"].(map[string]any)
	if verdict["safeToMerge"] != false || verdict["summary"] != "Needs work." {
		t.Fatalf("current verdict = %v", verdict)
	}

	older := actions.Artifact{
		ActionID:  "review",
		SHA:       "oldsha",
		CreatedAt: time.Now().UTC().Add(time.Hour),
		Origin:    "mcp",
		Review: &review.Review{
			Verdict: review.Verdict{SafeToMerge: true, Summary: "Old verdict."},
			Findings: []review.Finding{
				{ID: "F1", Severity: review.SeverityNitpick, Category: review.CategoryTests, Title: "Old", Claim: "c", File: "README.md", Line: 1, Anchored: true},
			},
		},
	}
	if err := api.store.Put("acme", "web", 1, older); err != nil {
		t.Fatal(err)
	}
	if err := api.store.Delete("acme", "web", 1, api.head, "review"); err != nil {
		t.Fatal(err)
	}
	out, isErr = callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("get_pr stale error = %v", out)
	}
	summary, ok = out["review"].(map[string]any)
	if !ok {
		t.Fatalf("get_pr stale review = %v, want summary", out["review"])
	}
	if summary["status"] != "stale" || summary["sha"] != "oldsha" || int(summary["findingCount"].(float64)) != 1 {
		t.Fatalf("stale review summary = %v", summary)
	}
}

func TestMCPGetPRAndListFindingsDismissedCounts(t *testing.T) {
	api := newTestAPI(t)
	current := actions.Artifact{
		ActionID:  "review",
		SHA:       api.head,
		CreatedAt: time.Now().UTC(),
		Origin:    "mcp",
		Review: &review.Review{
			Verdict: review.Verdict{SafeToMerge: false, Summary: "Needs work."},
			Findings: []review.Finding{
				{ID: "F1", Severity: review.SeverityBlocking, Category: review.CategoryCorrectness, Title: "One", Claim: "claim one", File: "README.md", Line: 1, Anchored: true, Dismissed: true},
				{ID: "F2", Severity: review.SeverityWarning, Category: review.CategoryTests, Title: "Two", Claim: "claim two", File: "README.md", Line: 1, Anchored: true},
				{ID: "F3", Severity: review.SeverityPraise, Category: review.CategoryDesign, Title: "Three", Claim: "claim three", File: "README.md", Line: 1, Anchored: true, Dismissed: true},
			},
		},
	}
	if err := api.store.Put("acme", "web", 1, current); err != nil {
		t.Fatal(err)
	}

	out, isErr := callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("get_pr error = %v", out)
	}
	summary := out["review"].(map[string]any)
	if int(summary["findingCount"].(float64)) != 1 || int(summary["dismissedCount"].(float64)) != 2 {
		t.Fatalf("get_pr counts = %v, want 1 active and 2 dismissed", summary)
	}
	verdict := summary["verdict"].(map[string]any)
	if verdict["safeToMerge"] != true || verdict["summary"] != "Needs work." {
		t.Fatalf("get_pr effective verdict = %v", verdict)
	}

	out, isErr = callTool(t, api.server.mcp, "list_findings", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("list_findings error = %v", out)
	}
	if out["repo"] != "acme/web" || int(out["number"].(float64)) != 1 || out["headSHA"] != api.head || out["reviewSHA"] != api.head || out["status"] != "current" {
		t.Fatalf("list_findings identity = %v", out)
	}
	if out["verdict"].(map[string]any)["safeToMerge"] != true {
		t.Fatalf("list_findings verdict = %v", out["verdict"])
	}
	findings := out["findings"].([]any)
	if len(findings) != 1 {
		t.Fatalf("active findings = %v, want only F2", findings)
	}
	active := findings[0].(map[string]any)
	if active["id"] != "F2" || active["claim"] != "claim two" || active["title"] != "Two" {
		t.Fatalf("active finding = %v, want full F2 fields", active)
	}
	dismissed := out["dismissed"].([]any)
	if len(dismissed) != 2 {
		t.Fatalf("dismissed findings = %v, want F1 and F3", dismissed)
	}
	first := dismissed[0].(map[string]any)
	if first["id"] != "F1" || first["file"] != "README.md" || int(first["line"].(float64)) != 1 || first["severity"] != "blocking" || first["category"] != "correctness" || first["title"] != "One" {
		t.Fatalf("dismissed entry = %v", first)
	}
	if _, leaked := first["claim"]; leaked {
		t.Fatalf("dismissed entry leaks claim: %v", first)
	}

	// A stale review reports its own effective verdict and status.
	older := actions.Artifact{
		ActionID:  "review",
		SHA:       "oldsha",
		CreatedAt: time.Now().UTC().Add(time.Hour),
		Origin:    "mcp",
		Review: &review.Review{
			Verdict: review.Verdict{SafeToMerge: false, Summary: "Old verdict."},
			Findings: []review.Finding{
				{ID: "F1", Severity: review.SeverityWarning, Category: review.CategoryCorrectness, Title: "Old dismissed", Claim: "c", File: "README.md", Line: 1, Anchored: true, Dismissed: true},
			},
		},
	}
	if err := api.store.Put("acme", "web", 1, older); err != nil {
		t.Fatal(err)
	}
	if err := api.store.Delete("acme", "web", 1, api.head, "review"); err != nil {
		t.Fatal(err)
	}
	out, isErr = callTool(t, api.server.mcp, "list_findings", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("stale list_findings error = %v", out)
	}
	if out["status"] != "stale" || out["reviewSHA"] != "oldsha" || out["headSHA"] != api.head {
		t.Fatalf("stale list_findings identity = %v", out)
	}
	if len(out["findings"].([]any)) != 0 || len(out["dismissed"].([]any)) != 1 {
		t.Fatalf("stale list_findings split = findings %v dismissed %v", out["findings"], out["dismissed"])
	}
	out, isErr = callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("stale get_pr error = %v", out)
	}
	summary = out["review"].(map[string]any)
	if summary["status"] != "stale" || int(summary["findingCount"].(float64)) != 0 || int(summary["dismissedCount"].(float64)) != 1 {
		t.Fatalf("stale get_pr counts = %v", summary)
	}

	if err := api.store.Delete("acme", "web", 1, "oldsha", "review"); err != nil {
		t.Fatal(err)
	}
	out, isErr = callTool(t, api.server.mcp, "list_findings", map[string]any{"repo": "acme/web", "number": 1})
	if !isErr || toolErrorCode(t, out) != "not_found" {
		t.Fatalf("missing review list_findings = %v isErr=%v, want not_found", out, isErr)
	}
}

func TestMCPSaveReviewReplaceResetsDismissals(t *testing.T) {
	api := newTestAPI(t)
	if _, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1}); isErr {
		t.Fatal("start_review failed")
	}
	findings := []any{map[string]any{
		"severity": "warning", "category": "correctness", "title": "Dismiss me", "claim": "claim",
		"file": "README.md", "evidence": "head",
	}}
	out, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict":  map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": findings,
	})
	if isErr {
		t.Fatalf("save_review error = %v", out)
	}
	before, ok := api.store.Get("acme", "web", 1, api.head, "review")
	if !ok || before.Review == nil || len(before.Review.Findings) != 1 {
		t.Fatalf("stored review = %+v", before)
	}
	if _, err := api.store.Update("acme", "web", 1, api.head, "review", func(artifact *actions.Artifact) error {
		artifact.Review.Findings[0].Dismissed = true
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	previousID := before.Review.Findings[0].ID

	out, isErr = callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head, "replace": true,
		"verdict":  map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": findings,
	})
	if isErr {
		t.Fatalf("replace save_review error = %v", out)
	}
	after, ok := api.store.Get("acme", "web", 1, api.head, "review")
	if !ok || after.Review == nil || len(after.Review.Findings) != 1 {
		t.Fatalf("stored review after replace = %+v", after)
	}
	if after.Review.Findings[0].ID != previousID || after.Review.Findings[0].Dismissed {
		t.Fatalf("finding after replace = %+v, want id %s and active", after.Review.Findings[0], previousID)
	}
}

func TestMCPEmptyHeadSHANeverReportsOlderReviewAsCurrent(t *testing.T) {
	api := newTestAPI(t)
	if err := api.store.Put("acme", "web", 1, actions.Artifact{
		ActionID:  "review",
		SHA:       api.head,
		CreatedAt: time.Now().UTC(),
		Origin:    "mcp",
		Review:    &review.Review{Verdict: review.Verdict{SafeToMerge: true}},
	}); err != nil {
		t.Fatal(err)
	}
	api.provider.head = ""

	out, isErr := callTool(t, api.server.mcp, "list_prs", map[string]any{"repo": "acme/web"})
	if isErr {
		t.Fatalf("list_prs error = %v", out)
	}
	pr := out["prs"].([]any)[0].(map[string]any)
	if pr["triageReviewStatus"] != "none" {
		t.Fatalf("status = %v, want none when the head SHA is empty", pr["triageReviewStatus"])
	}

	out, isErr = callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	if !isErr {
		t.Fatalf("get_pr with empty head = %v, want error", out)
	}
	if code := toolErrorCode(t, out); code != "github_error" {
		t.Fatalf("get_pr error code = %q, want github_error", code)
	}
}

func TestMCPRPCRouteAuthAndNotification(t *testing.T) {
	api := newTestAPI(t)
	handler := api.server.Handler()
	const initialize = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`

	unauthorized := serveRequest(handler, "POST", "/mcp/rpc", initialize, "")
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated /mcp/rpc status = %d, body = %s", unauthorized.Code, unauthorized.Body.String())
	}

	initialized := serveRequest(handler, "POST", "/mcp/rpc", initialize, "Bearer token")
	if initialized.Code != http.StatusOK {
		t.Fatalf("initialize status = %d, body = %s", initialized.Code, initialized.Body.String())
	}
	if contentType := initialized.Header().Get("Content-Type"); contentType != "application/json" {
		t.Fatalf("initialize Content-Type = %q, want application/json", contentType)
	}
	var initFrame struct {
		JSONRPC string         `json:"jsonrpc"`
		ID      int            `json:"id"`
		Result  map[string]any `json:"result"`
		Error   any            `json:"error"`
	}
	if err := json.Unmarshal(initialized.Body.Bytes(), &initFrame); err != nil {
		t.Fatalf("decode initialize response: %v", err)
	}
	if initFrame.JSONRPC != "2.0" || initFrame.ID != 1 || initFrame.Result == nil || initFrame.Error != nil {
		t.Fatalf("initialize frame = %+v", initFrame)
	}

	callBody, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      2,
		"method":  "tools/call",
		"params":  map[string]any{"name": "list_prs", "arguments": map[string]any{"repo": "acme/web"}},
	})
	called := serveRequest(handler, "POST", "/mcp/rpc", string(callBody), "Bearer token")
	if called.Code != http.StatusOK {
		t.Fatalf("tools/call status = %d, body = %s", called.Code, called.Body.String())
	}
	var callFrame struct {
		ID     int `json:"id"`
		Result struct {
			IsError bool `json:"isError"`
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"result"`
		Error any `json:"error"`
	}
	if err := json.Unmarshal(called.Body.Bytes(), &callFrame); err != nil {
		t.Fatalf("decode tools/call response: %v", err)
	}
	if callFrame.ID != 2 || callFrame.Error != nil || callFrame.Result.IsError || len(callFrame.Result.Content) != 1 {
		t.Fatalf("tools/call frame = %+v", callFrame)
	}
	if !strings.Contains(callFrame.Result.Content[0].Text, "acme/web") {
		t.Fatalf("list_prs content = %q, want acme/web", callFrame.Result.Content[0].Text)
	}

	notification := serveRequest(handler, "POST", "/mcp/rpc", `{"jsonrpc":"2.0","method":"notifications/initialized"}`, "Bearer token")
	if notification.Code != http.StatusNoContent {
		t.Fatalf("notification status = %d, want 204, body = %s", notification.Code, notification.Body.String())
	}
	if notification.Body.Len() != 0 {
		t.Fatalf("notification body = %q, want empty", notification.Body.String())
	}
}

func TestMCPContextToolsAndCaps(t *testing.T) {
	api := newTestAPI(t)
	out, isErr := callTool(t, api.server.mcp, "add_context", map[string]any{
		"repo": "acme/web", "number": 1, "source": "linear", "title": "Issue",
		"url": "https://linear.app/acme/issue/ENG-1", "body": "Body text",
	})
	if isErr {
		t.Fatalf("add_context error = %v", out)
	}
	if out["id"] != "C1" {
		t.Fatalf("entry = %v", out)
	}
	out, isErr = callTool(t, api.server.mcp, "add_context", map[string]any{
		"repo": "acme/web", "number": 1, "source": "url", "title": "Bad", "url": "ftp://example.com", "body": "x",
	})
	if !isErr || toolErrorCode(t, out) != contextstore.CodeInvalid {
		t.Fatalf("bad url result = %v isErr=%v", out, isErr)
	}
	out, isErr = callTool(t, api.server.mcp, "remove_context", map[string]any{"repo": "acme/web", "number": 1, "entryID": "C99"})
	if !isErr || toolErrorCode(t, out) != contextstore.CodeNotFound {
		t.Fatalf("unknown id result = %v isErr=%v", out, isErr)
	}
	out, isErr = callTool(t, api.server.mcp, "remove_context", map[string]any{"repo": "acme/web", "number": 1, "entryID": "C1"})
	if isErr {
		t.Fatalf("remove_context error = %v", out)
	}
	if len(out["entries"].([]any)) != 0 {
		t.Fatalf("entries after remove = %v", out["entries"])
	}
	out, isErr = callTool(t, api.server.mcp, "add_context", map[string]any{"repo": "untracked/repo", "number": 1, "source": "note", "title": "T", "body": "b"})
	if !isErr || toolErrorCode(t, out) != "repo_not_tracked" {
		t.Fatalf("untracked repo result = %v isErr=%v", out, isErr)
	}
}

func TestMCPStartReviewSaveReviewAndWorktreeLifecycle(t *testing.T) {
	api := newTestAPI(t)

	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	if briefOut["guideVersion"] != review.ReviewGuideVersion || briefOut["headSHA"] != api.head {
		t.Fatalf("brief = %v", briefOut)
	}
	work := briefOut["worktree"].(string)
	if info, err := os.Stat(work); err != nil || !info.IsDir() {
		t.Fatalf("worktree %q missing: %v", work, err)
	}
	if !strings.HasPrefix(work, api.root) {
		t.Fatalf("worktree = %q, want under %q", work, api.root)
	}
	if briefOut["instructions"] == "" {
		t.Fatal("brief has no instructions")
	}
	briefDir, _ := briefOut["briefDir"].(string)
	if briefDir == "" {
		t.Fatal("brief has no briefDir")
	}
	if info, err := os.Stat(briefDir); err != nil || !info.IsDir() {
		t.Fatalf("briefDir %q missing: %v", briefDir, err)
	}
	if !strings.HasPrefix(briefDir, api.briefDir) {
		t.Fatalf("briefDir = %q, want under %q", briefDir, api.briefDir)
	}

	// A failed save (head moved) keeps the worktree and brief.
	api.provider.head = "dddddddddddddddddddddddddddddddddddddddd"
	movedOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict": map[string]any{"safeToMerge": true, "summary": "ok"}, "findings": []any{},
	})
	if !isErr || toolErrorCode(t, movedOut) != "head_moved" {
		t.Fatalf("moved result = %v isErr=%v", movedOut, isErr)
	}
	if _, err := os.Stat(work); err != nil {
		t.Fatalf("worktree removed on failed save: %v", err)
	}
	if _, err := os.Stat(briefDir); err != nil {
		t.Fatalf("brief removed on failed save: %v", err)
	}
	api.provider.head = api.head

	finding := func(title, evidence, guidelineQuote string) map[string]any {
		item := map[string]any{
			"severity": "warning", "category": "correctness", "title": title, "claim": "claim",
			"file": "README.md", "evidence": evidence,
		}
		if guidelineQuote != "" {
			item["category"] = "conventions"
			item["guidelineQuote"] = guidelineQuote
		}
		return item
	}
	findings := []any{
		finding("Anchored finding", "head", ""),
		finding("Unchanged line", "not a changed line", ""),
		finding("Bad guideline", "head", "Invented rule that does not exist"),
		finding("Anchored finding", "head", ""),
	}
	for i := 0; i < 12; i++ {
		findings = append(findings, finding(fmt.Sprintf("Extra finding %d", i), "head", ""))
	}
	saveOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"reviewedBy": strings.Repeat("s", 100),
		"verdict":    map[string]any{"safeToMerge": true, "summary": "Looks fine."},
		"findings":   findings,
	})
	if isErr {
		t.Fatalf("save_review error = %v", saveOut)
	}
	if _, err := os.Stat(work); !os.IsNotExist(err) {
		t.Fatalf("worktree survived successful save: %v", err)
	}
	if _, err := os.Stat(briefDir); !os.IsNotExist(err) {
		t.Fatalf("brief survived successful save: %v", err)
	}
	if _, ok := saveOut["review"]; ok {
		t.Fatalf("save_review result still carries the full review: %v", saveOut)
	}
	if saveOut["safeToMerge"] != true || saveOut["summary"] != "Looks fine." {
		t.Fatalf("verdict = %v", saveOut)
	}
	if int(saveOut["kept"].(float64)) != 13 {
		t.Fatalf("kept = %v, want 13", saveOut["kept"])
	}
	savedFindings := saveOut["findings"].([]any)
	if len(savedFindings) != 13 {
		t.Fatalf("saved findings = %d, want 13", len(savedFindings))
	}
	first := savedFindings[0].(map[string]any)
	if first["id"] == "" || first["title"] == "" || first["file"] == "" {
		t.Fatalf("saved finding summary = %v", first)
	}
	for _, bodyField := range []string{"claim", "evidence", "suggestion"} {
		if _, ok := first[bodyField]; ok {
			t.Fatalf("save_review leaked finding field %s: %v", bodyField, first)
		}
	}
	droppedReasons, _ := saveOut["droppedReasons"].([]any)
	reasonSet := map[string]bool{}
	for _, raw := range droppedReasons {
		reasonSet[raw.(string)] = true
	}
	for _, want := range []string{"evidence_not_changed", "guideline_mismatch", "duplicate"} {
		if !reasonSet[want] {
			t.Fatalf("droppedReasons = %v, missing %s", droppedReasons, want)
		}
	}
	if reasonSet["cap"] {
		t.Fatalf("droppedReasons = %v, must not cap findings", droppedReasons)
	}
	stored, ok := api.store.Get("acme", "web", 1, api.head, "review")
	if !ok || stored.Origin != "mcp" || len([]rune(stored.Signature)) != 80 {
		t.Fatalf("stored artifact = %+v, ok=%v", stored, ok)
	}
	if stored.Review == nil || len(stored.Review.Findings) != 13 || len(stored.Review.Dropped) == 0 {
		t.Fatalf("stored review lost findings or dropped entries: %+v", stored.Review)
	}
	dropped := stored.Review.Dropped
	reasons := map[string]int{}
	for _, item := range dropped {
		reasons[item.Reason]++
	}
	if reasons["evidence_not_changed"] != 1 || reasons["guideline_mismatch"] != 1 || reasons["duplicate"] != 1 || reasons["cap"] != 0 {
		t.Fatalf("dropped reasons = %v", reasons)
	}

	// A second save at the same head needs replace: true.
	headSHA := api.head
	existsOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": headSHA,
		"verdict": map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": []any{map[string]any{
			"severity": "blocking", "category": "correctness", "title": "Blocks merge", "claim": "bug",
			"file": "README.md", "evidence": "head",
		}},
	})
	if !isErr || toolErrorCode(t, existsOut) != "review_exists" {
		t.Fatalf("same-head save = %v isErr=%v, want review_exists", existsOut, isErr)
	}

	// Blocking finding forces safeToMerge false.
	updateOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": headSHA, "replace": true,
		"verdict": map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": []any{map[string]any{
			"severity": "blocking", "category": "correctness", "title": "Blocks merge", "claim": "bug",
			"file": "README.md", "evidence": "head",
		}},
	})
	if isErr {
		t.Fatalf("blocking save error = %v", updateOut)
	}
	if updateOut["safeToMerge"] != false {
		t.Fatalf("blocking verdict = %v", updateOut)
	}
}

func TestMCPSaveReviewInvalidInputKeepsBriefAndWorktree(t *testing.T) {
	api := newTestAPI(t)
	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	work := briefOut["worktree"].(string)
	briefDir := briefOut["briefDir"].(string)

	invalidOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict": map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": []any{map[string]any{
			"severity": "warning", "category": "correctness",
			"title": strings.Repeat("t", review.MaxTitleRunes+1), "claim": "claim",
			"file": "README.md", "evidence": "head",
		}},
	})
	if !isErr || toolErrorCode(t, invalidOut) != "invalid_input" {
		t.Fatalf("over-limit result = %v isErr=%v, want invalid_input", invalidOut, isErr)
	}
	if _, err := os.Stat(work); err != nil {
		t.Fatalf("worktree removed on invalid save: %v", err)
	}
	if _, err := os.Stat(briefDir); err != nil {
		t.Fatalf("brief removed on invalid save: %v", err)
	}
	if _, ok := api.store.Get("acme", "web", 1, api.head, "review"); ok {
		t.Fatal("invalid save stored a review artifact")
	}

	saveOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict": map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": []any{map[string]any{
			"severity": "warning", "category": "correctness", "title": "Valid finding",
			"claim": "claim", "file": "README.md", "evidence": "head",
		}},
	})
	if isErr {
		t.Fatalf("valid save after invalid input error = %v", saveOut)
	}
	if int(saveOut["kept"].(float64)) != 1 {
		t.Fatalf("kept = %v, want 1", saveOut["kept"])
	}
	if _, err := os.Stat(work); !os.IsNotExist(err) {
		t.Fatalf("worktree survived successful save: %v", err)
	}
	if _, err := os.Stat(briefDir); !os.IsNotExist(err) {
		t.Fatalf("brief survived successful save: %v", err)
	}
}

func TestMCPSaveReviewKeepsAllValidatedFindings(t *testing.T) {
	api := newTestAPI(t)
	if _, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1}); isErr {
		t.Fatal("start_review failed")
	}
	findings := make([]any, 0, 50)
	for i := 0; i < 50; i++ {
		findings = append(findings, map[string]any{
			"severity": "warning", "category": "correctness", "title": fmt.Sprintf("Finding %d", i),
			"claim": "claim", "file": "README.md", "evidence": "head",
		})
	}
	out, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict":  map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": findings,
	})
	if isErr {
		t.Fatalf("save_review error = %v", out)
	}
	if int(out["kept"].(float64)) != 50 || int(out["dropped"].(float64)) != 0 {
		t.Fatalf("save_review counts = %v", out)
	}
	if saved := out["findings"].([]any); len(saved) != 50 {
		t.Fatalf("saved findings = %d, want 50", len(saved))
	}
	stored, ok := api.store.Get("acme", "web", 1, api.head, "review")
	if !ok || stored.Review == nil || len(stored.Review.Findings) != 50 || stored.Review.Omitted != 0 {
		t.Fatalf("stored review = %+v ok=%v", stored, ok)
	}
	existsOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict":  map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": []any{},
	})
	if !isErr || toolErrorCode(t, existsOut) != "review_exists" {
		t.Fatalf("same-head overwrite = %v isErr=%v, want review_exists", existsOut, isErr)
	}
}

func TestMCPDeleteFindingAndClearReview(t *testing.T) {
	api := newTestAPI(t)
	// Two findings with IDs F1/F2; deleting F1 must leave F2 stable.
	reviewDoc := review.Review{
		Verdict: review.Verdict{SafeToMerge: false, Summary: "Needs work."},
		Findings: []review.Finding{
			{ID: "F1", Severity: review.SeverityBlocking, Category: review.CategoryCorrectness, Title: "One", Claim: "c", File: "README.md", Line: 1, Anchored: true},
			{ID: "F2", Severity: review.SeverityWarning, Category: review.CategoryCorrectness, Title: "Two", Claim: "c", File: "README.md", Line: 1, Anchored: true},
		},
	}
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: api.head, CreatedAt: time.Now().UTC(), Review: &reviewDoc}); err != nil {
		t.Fatal(err)
	}
	out, isErr := callTool(t, api.server.mcp, "delete_finding", map[string]any{"repo": "acme/web", "number": 1, "findingID": "F1"})
	if isErr {
		t.Fatalf("delete_finding error = %v", out)
	}
	if _, ok := out["review"]; ok {
		t.Fatalf("delete_finding result still carries the full review: %v", out)
	}
	if out["removed"] != "F1" || int(out["kept"].(float64)) != 1 {
		t.Fatalf("delete result = %v", out)
	}
	stored, _ := api.store.Get("acme", "web", 1, api.head, "review")
	if stored == nil || stored.Review == nil || len(stored.Review.Findings) != 1 || stored.Review.Findings[0].ID != "F2" {
		t.Fatalf("remaining findings = %+v", stored)
	}
	out, isErr = callTool(t, api.server.mcp, "delete_finding", map[string]any{"repo": "acme/web", "number": 1, "findingID": "F2"})
	if isErr {
		t.Fatalf("delete_finding second error = %v", out)
	}
	if int(out["kept"].(float64)) != 0 || out["safeToMerge"] != true || out["overridden"] != true {
		t.Fatalf("second delete result = %v", out)
	}
	out, isErr = callTool(t, api.server.mcp, "delete_finding", map[string]any{"repo": "acme/web", "number": 1, "findingID": "F99"})
	if !isErr || toolErrorCode(t, out) != "finding_not_found" {
		t.Fatalf("missing finding result = %v isErr=%v", out, isErr)
	}

	// Add artifact on another SHA, start a worktree, then clear all review artifacts and worktree.
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: "oldsha", CreatedAt: time.Now().UTC().Add(-time.Hour), Review: &reviewDoc}); err != nil {
		t.Fatal(err)
	}
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "explain", SHA: api.head, CreatedAt: time.Now().UTC(), Markdown: "keep me"}); err != nil {
		t.Fatal(err)
	}
	brief, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", brief)
	}
	work := brief["worktree"].(string)
	briefDir := brief["briefDir"].(string)
	clearOut, isErr := callTool(t, api.server.mcp, "clear_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("clear_review error = %v", clearOut)
	}
	if int(clearOut["cleared"].(float64)) != 2 {
		t.Fatalf("cleared = %v, want 2 review artifacts", clearOut["cleared"])
	}
	if _, ok := api.store.Latest("acme", "web", 1, "review"); ok {
		t.Fatal("review artifact survived clear_review")
	}
	if _, ok := api.store.Latest("acme", "web", 1, "explain"); !ok {
		t.Fatal("clear_review removed explain artifact")
	}
	if _, err := os.Stat(work); !os.IsNotExist(err) {
		t.Fatalf("worktree survived clear_review: %v", err)
	}
	if _, err := os.Stat(briefDir); !os.IsNotExist(err) {
		t.Fatalf("brief survived clear_review: %v", err)
	}
}

func TestMCPStartReviewManifestAndReadBrief(t *testing.T) {
	api := newTestAPI(t)
	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	if briefOut["effort"] != "balanced" {
		t.Fatalf("default effort = %v, want balanced", briefOut["effort"])
	}
	if briefOut["guideVersion"] != review.ReviewGuideVersion {
		t.Fatalf("guideVersion = %v", briefOut["guideVersion"])
	}
	for _, old := range []string{"guidelines", "changedFiles", "semanticDiff", "uncoveredDiff"} {
		if _, ok := briefOut[old]; ok {
			t.Fatalf("manifest still carries inline %s", old)
		}
	}
	encoded, _ := json.Marshal(briefOut)
	if len(encoded) >= 8<<10 {
		t.Fatalf("start_review result is %d bytes, want under 8 KB", len(encoded))
	}
	sections := briefOut["sections"].([]any)
	if len(sections) != 5 {
		t.Fatalf("sections = %v", sections)
	}
	names := map[string]bool{}
	for _, raw := range sections {
		section := raw.(map[string]any)
		name := section["name"].(string)
		names[name] = true
		path := section["path"].(string)
		info, err := os.Stat(path)
		if err != nil {
			t.Fatalf("section %s path %s: %v", name, path, err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("section %s mode = %o, want 600", name, info.Mode().Perm())
		}
	}
	for _, want := range []string{"instructions", "guidelines", "context", "changed-files", "diff"} {
		if !names[want] {
			t.Fatalf("manifest missing section %s: %v", want, names)
		}
	}
	for _, gone := range []string{"semantic", "uncovered"} {
		if names[gone] {
			t.Fatalf("manifest still has section %s: %v", gone, names)
		}
	}
	diffOut, isErr := callTool(t, api.server.mcp, "read_brief", map[string]any{
		"repo": "acme/web", "number": 1, "section": "diff", "limit": briefstore.MaxReadLines,
	})
	if isErr {
		t.Fatalf("read_brief diff error = %v", diffOut)
	}
	diffText, _ := diffOut["text"].(string)
	if !strings.Contains(diffText, "diff --git a/README.md b/README.md") || !strings.Contains(diffText, "+head") {
		t.Fatalf("diff section does not contain the real git diff: %q", diffText)
	}
	if strings.Contains(diffText, "| Status | Type | Name |") {
		t.Fatalf("diff section leaked semantic report markup: %q", diffText)
	}

	args := map[string]any{"repo": "acme/web", "number": 1, "section": "instructions", "offset": 0, "limit": 2}
	readOut, isErr := callTool(t, api.server.mcp, "read_brief", args)
	if isErr {
		t.Fatalf("read_brief error = %v", readOut)
	}
	if readOut["offset"].(float64) != 0 || readOut["returnedLines"].(float64) != 2 || readOut["more"] != true {
		t.Fatalf("read_brief slice = %v", readOut)
	}
	nextOffset := int(readOut["nextOffset"].(float64))
	if nextOffset <= 0 {
		t.Fatalf("nextOffset = %d", nextOffset)
	}
	readOut, isErr = callTool(t, api.server.mcp, "read_brief", map[string]any{
		"repo": "acme/web", "number": 1, "section": "instructions", "offset": nextOffset, "limit": 2,
	})
	if isErr || readOut["offset"].(float64) != float64(nextOffset) || readOut["returnedLines"].(float64) != 2 {
		t.Fatalf("read_brief continuation = %v isErr=%v", readOut, isErr)
	}
	if int(readOut["totalLines"].(float64)) <= 2 {
		t.Fatalf("totalLines = %v", readOut["totalLines"])
	}
	readOut, isErr = callTool(t, api.server.mcp, "read_brief", map[string]any{
		"repo": "acme/web", "number": 1, "section": "instructions", "limit": 999,
	})
	if isErr || int(readOut["limit"].(float64)) != briefstore.MaxReadLines {
		t.Fatalf("read_brief limit clamp = %v isErr=%v", readOut, isErr)
	}
	readOut, isErr = callTool(t, api.server.mcp, "read_brief", map[string]any{
		"repo": "acme/web", "number": 1, "section": "../instructions",
	})
	if !isErr || toolErrorCode(t, readOut) != "invalid_input" {
		t.Fatalf("read_brief allowlist = %v isErr=%v", readOut, isErr)
	}
	readOut, isErr = callTool(t, api.server.mcp, "read_brief", map[string]any{
		"repo": "acme/web", "number": 1, "section": "instructions", "offset": -1,
	})
	if !isErr || toolErrorCode(t, readOut) != "invalid_input" {
		t.Fatalf("read_brief negative offset = %v isErr=%v", readOut, isErr)
	}

	invalidOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{
		"repo": "acme/web", "number": 1, "effort": "extreme",
	})
	if !isErr || toolErrorCode(t, invalidOut) != "invalid_input" {
		t.Fatalf("invalid effort = %v isErr=%v", invalidOut, isErr)
	}
}

func TestMCPStartReviewBoundsLargeDescription(t *testing.T) {
	api := newTestAPI(t)
	api.provider.description = strings.Repeat("d", 5000) + "\nlast line\n"
	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	pr := briefOut["pr"].(map[string]any)
	if got := pr["description"].(string); got != "" {
		t.Fatalf("large pr.description was not omitted: %d runes", len([]rune(got)))
	}
	encoded, _ := json.Marshal(briefOut)
	if len(encoded) >= 8<<10 {
		t.Fatalf("start_review result is %d bytes, want under 8 KB", len(encoded))
	}
	contextPath := ""
	for _, section := range briefOut["sections"].([]any) {
		if section.(map[string]any)["name"] == "context" {
			contextPath = section.(map[string]any)["path"].(string)
		}
	}
	if contextPath == "" {
		t.Fatal("context section missing from manifest")
	}
	// The full description still lives in context.md for the reviewer.
	data, err := os.ReadFile(contextPath)
	if err != nil {
		t.Fatalf("read context section: %v", err)
	}
	if !strings.Contains(string(data), strings.Repeat("d", 5000)) {
		t.Fatal("full PR description missing from context section")
	}
}

func TestMCPStartReviewCompactMediumDescription(t *testing.T) {
	api := newTestAPI(t)
	description := strings.Repeat("d", 3000) + "\nlast line\n"
	api.provider.description = description
	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	encoded, _ := json.Marshal(briefOut)
	if len(encoded) >= 8<<10 {
		t.Fatalf("start_review result is %d bytes, want under 8 KB", len(encoded))
	}
	pr := briefOut["pr"].(map[string]any)
	if pr["description"] != "" {
		t.Fatalf("pr.description should not duplicate the fallback context: %d bytes", len(pr["description"].(string)))
	}
	ctx := briefOut["context"].(map[string]any)
	if description, _ := ctx["description"].(string); description != "" {
		t.Fatalf("context.description should be previewed for a medium description: %d bytes", len(description))
	}
	if preview, _ := ctx["preview"].(string); preview == "" {
		t.Fatal("medium description context should carry a preview")
	}
	contextPath := ""
	for _, section := range briefOut["sections"].([]any) {
		if section.(map[string]any)["name"] == "context" {
			contextPath = section.(map[string]any)["path"].(string)
		}
	}
	if contextPath == "" {
		t.Fatal("context section missing from manifest")
	}
	data, err := os.ReadFile(contextPath)
	if err != nil {
		t.Fatalf("read context section: %v", err)
	}
	if !strings.Contains(string(data), description) {
		t.Fatal("full PR description missing from context section")
	}
}

func TestMCPStartReviewLargeDescriptionWithStoredEntries(t *testing.T) {
	api := newTestAPI(t)
	api.provider.description = strings.Repeat("d", 5000) + "\nlast line\n"
	if _, err := api.context.Add("acme", "web", 1, contextstore.Input{
		Source: "linear", Title: "Issue", Body: "Stored context requirement",
	}); err != nil {
		t.Fatal(err)
	}
	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	pr := briefOut["pr"].(map[string]any)
	if got := pr["description"].(string); got != "" {
		t.Fatalf("large pr.description was not omitted: %d runes", len([]rune(got)))
	}
	if ctx := briefOut["context"].(map[string]any); ctx["source"] != "entries" {
		t.Fatalf("context = %v, want entries", ctx)
	}
	contextPath := ""
	for _, section := range briefOut["sections"].([]any) {
		if section.(map[string]any)["name"] == "context" {
			contextPath = section.(map[string]any)["path"].(string)
		}
	}
	if contextPath == "" {
		t.Fatal("context section missing from manifest")
	}
	data, err := os.ReadFile(contextPath)
	if err != nil {
		t.Fatalf("read context section: %v", err)
	}
	text := string(data)
	if !strings.Contains(text, "Stored context requirement") || !strings.Contains(text, strings.Repeat("d", 5000)) {
		t.Fatalf("context.md lost entries or full PR description: %q", text)
	}
}

func TestMCPStartReviewLargeStoredContextPreview(t *testing.T) {
	api := newTestAPI(t)
	body := strings.Repeat("c", 6000)
	if _, err := api.context.Add("acme", "web", 1, contextstore.Input{
		Source: "linear", Title: "Large issue", Body: body,
	}); err != nil {
		t.Fatal(err)
	}
	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	ctx := briefOut["context"].(map[string]any)
	if ctx["source"] != "entries" || int(ctx["entryCount"].(float64)) != 1 {
		t.Fatalf("context = %v, want entries with entryCount 1", ctx)
	}
	preview, _ := ctx["preview"].(string)
	if preview == "" || len([]rune(preview)) > contextPreviewRunes+1 {
		t.Fatalf("preview rune length = %d, want non-empty and at most %d", len([]rune(preview)), contextPreviewRunes+1)
	}
	if entries, ok := ctx["entries"].([]any); !ok || len(entries) != 0 {
		t.Fatalf("manifest inline entries = %v, want empty", ctx["entries"])
	}
	if strings.Contains(preview, body) {
		t.Fatal("preview carried the full entry body")
	}
	encoded, _ := json.Marshal(briefOut)
	if len(encoded) >= 8<<10 {
		t.Fatalf("start_review result is %d bytes, want under 8 KB", len(encoded))
	}
	contextPath := ""
	for _, section := range briefOut["sections"].([]any) {
		if section.(map[string]any)["name"] == "context" {
			contextPath = section.(map[string]any)["path"].(string)
		}
	}
	if contextPath == "" {
		t.Fatal("context section missing from manifest")
	}
	data, err := os.ReadFile(contextPath)
	if err != nil {
		t.Fatalf("read context section: %v", err)
	}
	if !strings.Contains(string(data), body) {
		t.Fatal("full stored context body missing from context.md")
	}

	// Unit coverage for rune truncation on multi-byte preview text.
	truncated := contextPreview(review.ResolvedContext{Source: "entries"}, strings.Repeat("é", contextPreviewRunes+10))
	if !strings.HasSuffix(truncated.Preview, "…") || len([]rune(truncated.Preview)) != contextPreviewRunes+1 {
		t.Fatalf("unicode preview length = %d, want %d with ellipsis", len([]rune(truncated.Preview)), contextPreviewRunes+1)
	}
}

func TestMCPClearWorktreesHandlerClearsBriefs(t *testing.T) {
	api := newTestAPI(t)
	brief, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", brief)
	}
	briefDir := brief["briefDir"].(string)
	out, err := api.server.clearWorktreesHandler(context.Background(), &struct{}{})
	if err != nil {
		t.Fatalf("clearWorktreesHandler: %v", err)
	}
	if out.Body.Cleared != 1 {
		t.Fatalf("cleared = %d, want 1", out.Body.Cleared)
	}
	if _, err := os.Stat(briefDir); !os.IsNotExist(err) {
		t.Fatalf("brief survived clearWorktreesHandler: %v", err)
	}
	if _, err := os.Stat(api.briefDir); !os.IsNotExist(err) {
		t.Fatalf("brief root survived clearWorktreesHandler: %v", err)
	}
	out, err = api.server.clearWorktreesHandler(context.Background(), &struct{}{})
	if err != nil {
		t.Fatalf("clearWorktreesHandler with no briefs: %v", err)
	}
	if out.Body.Cleared != 0 {
		t.Fatalf("cleared with no worktrees = %d, want 0", out.Body.Cleared)
	}
}

func TestMCPGetDiffReturnsRealGitDiff(t *testing.T) {
	api := newTestAPI(t)
	out, isErr := callTool(t, api.server.mcp, "get_diff", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("get_diff error = %v", out)
	}
	for _, old := range []string{"semanticDiff", "uncoveredDiff", "semanticAvailable"} {
		if _, ok := out[old]; ok {
			t.Fatalf("get_diff still carries %s: %v", old, out)
		}
	}
	diffOut, ok := out["diff"].(map[string]any)
	if !ok {
		t.Fatalf("get_diff diff = %v, want bounded diff object", out["diff"])
	}
	text, _ := diffOut["text"].(string)
	if !strings.Contains(text, "diff --git a/README.md b/README.md") || !strings.Contains(text, "+head") {
		t.Fatalf("get_diff text does not contain the real git diff: %q", text)
	}
	if strings.Contains(text, "| Status | Type | Name |") {
		t.Fatalf("get_diff text leaked semantic report markup: %q", text)
	}
	changed, _ := out["changedFiles"].([]any)
	if len(changed) != 1 {
		t.Fatalf("changedFiles = %v, want one file", out["changedFiles"])
	}
}

func TestMCPConventionsFindingFromSkillsDoc(t *testing.T) {
	api := newTestAPI(t)
	if _, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1}); isErr {
		t.Fatal("start_review failed")
	}
	out, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict": map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": []any{map[string]any{
			"severity": "warning", "category": "conventions", "title": "Skill rule",
			"claim": "A subagent is expected to call a write tool.", "file": "README.md",
			"evidence": "head", "guidelineQuote": "Subagents never call Triage write tools.",
		}},
	})
	if isErr {
		t.Fatalf("save_review error = %v", out)
	}
	stored, ok := api.store.Get("acme", "web", 1, api.head, "review")
	if !ok || stored.Review == nil || len(stored.Review.Findings) != 1 {
		t.Fatalf("stored review = %+v ok=%v", stored, ok)
	}
	if stored.Review.Findings[0].Guideline != ".skills/actions/SKILL.md" {
		t.Fatalf("guideline = %q, want .skills/actions/SKILL.md", stored.Review.Findings[0].Guideline)
	}
}

func TestMCPStartReviewTruncatedSectionManifest(t *testing.T) {
	api := newTestAPI(t)
	big := strings.Repeat("Always write small functions and keep reviews bounded.\n", 400)
	if err := os.WriteFile(filepath.Join(api.work, "AGENTS.md"), []byte(big), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = api.work
		cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	runGit("add", "AGENTS.md")
	runGit("commit", "-m", "large guidelines")
	head := runGit("rev-parse", "HEAD")
	runGit("push", "origin", head+":refs/pull/1/head")
	api.head = head
	api.provider.head = head

	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{
		"repo": "acme/web", "number": 1, "effort": "low",
	})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	if briefOut["effort"] != "low" {
		t.Fatalf("effort = %v", briefOut["effort"])
	}
	var guidelines map[string]any
	for _, raw := range briefOut["sections"].([]any) {
		section := raw.(map[string]any)
		if section["name"] == "guidelines" {
			guidelines = section
		}
	}
	if guidelines == nil || guidelines["truncated"] != true {
		t.Fatalf("guidelines section = %v, want truncated at low budget", guidelines)
	}
}

func TestMCPAdvertisedToolsRejectUnknownArguments(t *testing.T) {
	service := (&Server{}).newMCPService()
	raw, _ := service.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	var response struct {
		Result struct {
			Tools []struct {
				Name        string
				Annotations map[string]bool
			}
		}
	}
	if err := json.Unmarshal(raw, &response); err != nil {
		t.Fatal(err)
	}
	wantAnnotations := map[string]mcp.ToolAnnotations{
		"list_prs":       {ReadOnlyHint: true, OpenWorldHint: true},
		"get_pr":         {ReadOnlyHint: true, OpenWorldHint: true},
		"get_diff":       {ReadOnlyHint: true, OpenWorldHint: true},
		"list_findings":  {ReadOnlyHint: true, OpenWorldHint: true},
		"start_review":   {DestructiveHint: true, OpenWorldHint: true},
		"read_brief":     {ReadOnlyHint: true},
		"save_review":    {DestructiveHint: true, OpenWorldHint: true},
		"delete_finding": {DestructiveHint: true},
		"clear_review":   {DestructiveHint: true},
		"add_context":    {},
		"remove_context": {DestructiveHint: true},
		"write_explain":  {DestructiveHint: true, OpenWorldHint: true},
	}
	for _, tool := range response.Result.Tools {
		t.Run(tool.Name, func(t *testing.T) {
			want, ok := wantAnnotations[tool.Name]
			if !ok {
				t.Fatalf("unexpected advertised tool %q", tool.Name)
			}
			delete(wantAnnotations, tool.Name)
			for hint, expected := range map[string]bool{
				"readOnlyHint":    want.ReadOnlyHint,
				"destructiveHint": want.DestructiveHint,
				"openWorldHint":   want.OpenWorldHint,
			} {
				got, exists := tool.Annotations[hint]
				if !exists {
					t.Errorf("missing annotation %s", hint)
				} else if got != expected {
					t.Errorf("annotation %s = %t, want %t", hint, got, expected)
				}
			}
			out, isErr := callTool(t, service, tool.Name, map[string]any{"unexpected": true})
			if !isErr || toolErrorCode(t, out) != "invalid_input" || !strings.Contains(fmt.Sprint(out), "unknown field") {
				t.Fatalf("unexpected argument result = %v, isError = %v", out, isErr)
			}
		})
	}
	for name := range wantAnnotations {
		t.Errorf("missing advertised tool %q", name)
	}
}

func TestMCPSaveReviewRejectsUnknownNestedArguments(t *testing.T) {
	service := (&Server{}).newMCPService()
	for _, tc := range []struct {
		field string
		value any
		path  string
	}{
		{"verdict", map[string]any{"overridden": true}, "arguments.verdict"},
		{"findings", []map[string]any{{"line": 1}}, "arguments.findings[0]"},
	} {
		t.Run(tc.field, func(t *testing.T) {
			out, isErr := callTool(t, service, "save_review", map[string]any{tc.field: tc.value})
			if !isErr || toolErrorCode(t, out) != "invalid_input" || !strings.Contains(fmt.Sprint(out), tc.path+" contains unknown field") {
				t.Fatalf("unexpected nested argument result = %v, isError = %v", out, isErr)
			}
		})
	}
}

func TestMCPWriteExplainAndArtifactRoute(t *testing.T) {
	api := newTestAPI(t)
	out, isErr := callTool(t, api.server.mcp, "write_explain", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head, "markdown": "   ",
	})
	if !isErr || toolErrorCode(t, out) != "invalid_input" {
		t.Fatalf("empty markdown result = %v isErr=%v", out, isErr)
	}
	out, isErr = callTool(t, api.server.mcp, "write_explain", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": "other", "markdown": "# Answer",
	})
	if !isErr || toolErrorCode(t, out) != "head_moved" {
		t.Fatalf("head mismatch result = %v isErr=%v", out, isErr)
	}
	out, isErr = callTool(t, api.server.mcp, "write_explain", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head, "markdown": "# Answer",
		"reviewedBy": strings.Repeat("x", 90),
	})
	if isErr {
		t.Fatalf("write_explain error = %v", out)
	}
	artifact := out["artifact"].(map[string]any)
	if artifact["origin"] != "mcp" || artifact["sha"] != api.head ||
		artifact["createdAt"] == nil || len([]rune(artifact["signature"].(string))) != 80 {
		t.Fatalf("artifact = %v", artifact)
	}

	if _, ok := artifact["markdown"]; ok {
		t.Fatalf("write_explain echoed stored markdown: %v", artifact)
	}

	// Artifact read route: current then stale then empty.
	resp, err := api.server.getArtifact(context.Background(), &artifactInput{
		PRPath: PRPath{RepoPath: RepoPath{Owner: "acme", Repo: "web"}, Number: 1},
		Kind:   "explain",
	})
	if err != nil {
		t.Fatalf("getArtifact: %v", err)
	}
	if resp.Body.Artifact == nil || resp.Body.Stale || resp.Body.Artifact.Markdown != "# Answer" {
		t.Fatalf("artifact response = %+v", resp.Body)
	}
	api.provider.head = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
	api.server.invalidatePR("acme", "web", 1)
	resp, err = api.server.getArtifact(context.Background(), &artifactInput{
		PRPath: PRPath{RepoPath: RepoPath{Owner: "acme", Repo: "web"}, Number: 1},
		Kind:   "explain",
	})
	if err != nil {
		t.Fatalf("getArtifact stale: %v", err)
	}
	if resp.Body.Artifact == nil || !resp.Body.Stale {
		t.Fatalf("stale response = %+v", resp.Body)
	}
	resp, err = api.server.getArtifact(context.Background(), &artifactInput{
		PRPath: PRPath{RepoPath: RepoPath{Owner: "acme", Repo: "web"}, Number: 1},
		Kind:   "review",
	})
	if err != nil {
		t.Fatalf("getArtifact empty: %v", err)
	}
	if resp.Body.Artifact != nil {
		t.Fatalf("expected empty artifact, got %+v", resp.Body)
	}
}

func TestReviewArtifactHistory(t *testing.T) {
	api := newTestAPI(t)
	older := strings.Repeat("a", 40)
	newer := strings.Repeat("b", 40)
	for index, sha := range []string{older, api.head, newer} {
		err := api.server.artifacts.Put("acme", "web", 1, actions.Artifact{
			ActionID: "review", SHA: sha, CreatedAt: time.Unix(int64(index), 0),
			Review: &review.Review{Verdict: review.Verdict{Summary: sha}},
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	result, err := api.server.getArtifact(context.Background(), &artifactInput{
		PRPath: PRPath{RepoPath: RepoPath{Owner: "acme", Repo: "web"}, Number: 1},
		Kind:   "review",
	})
	if err != nil {
		t.Fatal(err)
	}
	body := result.Body
	if body.Artifact == nil || body.Artifact.SHA != api.head || body.Stale ||
		len(body.Previous) != 2 || body.Previous[0].SHA != newer || body.Previous[1].SHA != older {
		t.Fatalf("unexpected history: %+v", body)
	}
}

func TestWorktreePruneRemovesLeftovers(t *testing.T) {
	api := newTestAPI(t)
	brief, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatal("start_review failed")
	}
	cleared, err := api.server.worktrees.Prune(context.Background(), []config.Repo{api.repo})
	if err != nil {
		t.Fatalf("Prune: %v", err)
	}
	if cleared != 1 {
		t.Fatalf("cleared = %d, want 1", cleared)
	}
	briefsCleared, err := api.briefs.Prune()
	if err != nil {
		t.Fatalf("brief Prune: %v", err)
	}
	if briefsCleared != 1 {
		t.Fatalf("briefs cleared = %d, want 1", briefsCleared)
	}
	if _, err := os.Stat(brief["briefDir"].(string)); !os.IsNotExist(err) {
		t.Fatalf("brief survived prune: %v", err)
	}
}

func TestSameHeadReplacePreservesMatchingIDsAndAllocatesFreshIDs(t *testing.T) {
	api := newTestAPI(t)
	if _, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1}); isErr {
		t.Fatal("start_review failed")
	}
	save := func(findings []map[string]any, replace bool) map[string]any {
		t.Helper()
		out, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
			"repo": "acme/web", "number": 1, "headSHA": api.head, "replace": replace,
			"verdict":  map[string]any{"safeToMerge": true, "summary": "ok"},
			"findings": findings,
		})
		if isErr {
			t.Fatalf("save_review error = %v", out)
		}
		return out
	}
	finding := func(title string) map[string]any {
		return map[string]any{
			"severity": "warning", "category": "correctness", "title": title,
			"claim": "claim", "file": "README.md", "evidence": "head",
		}
	}
	first := save([]map[string]any{finding("Old finding")}, false)
	oldID := first["findings"].([]any)[0].(map[string]any)["id"].(string)
	if oldID != "F1" {
		t.Fatalf("first finding id = %q, want F1", oldID)
	}

	// Publishing the old review created a comment marker for F1. Replacing the
	// review at the same head with a different finding must not reuse F1.
	second := save([]map[string]any{finding("New finding")}, true)
	newID := second["findings"].([]any)[0].(map[string]any)["id"].(string)
	if newID == oldID {
		t.Fatalf("replacement finding reused published id %q", newID)
	}
	published := publishedFindingIDs([]github.InlineComment{
		{Body: "<!-- triage:finding:" + oldID + " -->\n\n**warning** Old finding"},
	})
	if _, done := published[newID]; done {
		t.Fatalf("replacement finding %s suppressed by old published marker %s", newID, oldID)
	}

	// Replacing with the same finding keeps its ID, and a new finding gets a
	// fresh non-colliding ID.
	third := save([]map[string]any{finding("New finding"), finding("Third finding")}, true)
	saved := third["findings"].([]any)
	ids := map[string]string{}
	for _, raw := range saved {
		item := raw.(map[string]any)
		ids[item["title"].(string)] = item["id"].(string)
	}
	if ids["New finding"] != newID {
		t.Fatalf("matching finding id = %q, want preserved %q", ids["New finding"], newID)
	}
	if ids["Third finding"] == "" || ids["Third finding"] == oldID || ids["Third finding"] == newID {
		t.Fatalf("new finding id = %q, want fresh id", ids["Third finding"])
	}
}

func TestPreserveFindingIDsGivesFreshIDWhenEvidenceChanges(t *testing.T) {
	previous := []review.Finding{
		{ID: "F1", File: "README.md", Category: review.CategoryCorrectness, Title: "Same title", Line: 3, Evidence: "old line"},
	}
	current := []review.Finding{
		{File: "README.md", Category: review.CategoryCorrectness, Title: "Same title", Line: 4, Evidence: "new line"},
	}
	preserveFindingIDs(current, previous)
	if current[0].ID == "F1" {
		t.Fatalf("moved finding reused published id %q", current[0].ID)
	}

	unchanged := []review.Finding{
		{File: "README.md", Category: review.CategoryCorrectness, Title: "Same title", Line: 3, Evidence: "old line"},
	}
	preserveFindingIDs(unchanged, previous)
	if unchanged[0].ID != "F1" {
		t.Fatalf("unchanged finding id = %q, want preserved F1", unchanged[0].ID)
	}
}

func TestGetArtifactPropagatesProviderFailure(t *testing.T) {
	api := newTestAPI(t)
	if err := api.store.Put("acme", "web", 1, actions.Artifact{
		ActionID: "explain", SHA: "oldsha", CreatedAt: time.Now().UTC(), Markdown: "old",
	}); err != nil {
		t.Fatal(err)
	}
	api.provider.server.Close()
	resp, err := api.server.getArtifact(context.Background(), &artifactInput{
		PRPath: PRPath{RepoPath: RepoPath{Owner: "acme", Repo: "web"}, Number: 1},
		Kind:   "explain",
	})
	if err == nil {
		t.Fatalf("getArtifact = %+v, want provider error instead of claiming old artifact", resp)
	}
	var apiErr *apiError
	if !errors.As(err, &apiErr) || apiErr.status != http.StatusBadGateway {
		t.Fatalf("getArtifact error = %v, want 502 apiError", err)
	}
}

func TestGetArtifactRejectsMissingHeadSHA(t *testing.T) {
	api := newTestAPI(t)
	if err := api.store.Put("acme", "web", 1, actions.Artifact{
		ActionID: "explain", SHA: "oldsha", CreatedAt: time.Now().UTC(), Markdown: "old",
	}); err != nil {
		t.Fatal(err)
	}
	api.provider.head = ""
	api.server.invalidatePR("acme", "web", 1)
	resp, err := api.server.getArtifact(context.Background(), &artifactInput{
		PRPath:  PRPath{RepoPath: RepoPath{Owner: "acme", Repo: "web"}, Number: 1},
		Kind:    "explain",
		Refresh: true,
	})
	if err == nil {
		t.Fatalf("getArtifact = %+v, want error for missing head SHA", resp)
	}
	var apiErr *apiError
	if !errors.As(err, &apiErr) || apiErr.status != http.StatusBadGateway || apiErr.ErrorEnvelope.Error.Code != codeGitHub {
		t.Fatalf("getArtifact error = %v, want 502 github_error", err)
	}
}

func TestMCPStartReviewEffortSchemaCoversAllFiveLenses(t *testing.T) {
	api := newTestAPI(t)
	raw, respond := api.server.mcp.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	if !respond {
		t.Fatal("tools/list did not respond")
	}
	var frame struct {
		Result struct {
			Tools []struct {
				Name        string         `json:"name"`
				InputSchema map[string]any `json:"inputSchema"`
			} `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(raw, &frame); err != nil {
		t.Fatalf("decode tools/list: %v", err)
	}
	for _, tool := range frame.Result.Tools {
		if tool.Name != "start_review" {
			continue
		}
		props, _ := tool.InputSchema["properties"].(map[string]any)
		effort, _ := props["effort"].(map[string]any)
		description, _ := effort["description"].(string)
		if !strings.Contains(description, "all five lenses") {
			t.Fatalf("effort description = %q, want all five lenses", description)
		}
		if strings.Contains(description, "at most two lenses") {
			t.Fatalf("effort description = %q, must not limit balanced to two lenses", description)
		}
		return
	}
	t.Fatal("start_review tool not listed")
}

func TestMCPContextReadFailureSurfacesInReviewTools(t *testing.T) {
	api := newTestAPI(t)
	if _, err := api.context.Add("acme", "web", 1, contextstore.Input{
		Source: "note", Title: "Stored", Body: "Requirement",
	}); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(api.contextDir, "acme", "web", "1.json")
	if err := os.WriteFile(path, []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, tool := range []string{"get_pr", "start_review"} {
		out, isErr := callTool(t, api.server.mcp, tool, map[string]any{"repo": "acme/web", "number": 1})
		if !isErr || toolErrorCode(t, out) != "internal_error" {
			t.Fatalf("%s result = %v isErr=%v, want internal_error", tool, out, isErr)
		}
	}
	// PR detail keeps additive degradation for a corrupt context file.
	recorder := serveRequest(api.server.Handler(), "GET", "/pr/acme/web/1", "", "Bearer token")
	if recorder.Code != http.StatusOK {
		t.Fatalf("PR detail status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
}

func TestMCPGuidelineReadFailureFailsReviewTools(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root ignores directory permissions")
	}
	api := newTestAPI(t)
	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	work := briefOut["worktree"].(string)
	skillsDir := filepath.Join(work, ".skills")
	if err := os.Chmod(skillsDir, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(skillsDir, 0o755) })

	out, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if !isErr || toolErrorCode(t, out) != "internal_error" {
		t.Fatalf("start_review with unreadable guidelines = %v isErr=%v, want internal_error", out, isErr)
	}
	saveOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict": map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": []any{map[string]any{
			"severity": "warning", "category": "correctness", "title": "Finding",
			"claim": "claim", "file": "README.md", "evidence": "head",
		}},
	})
	if !isErr || toolErrorCode(t, saveOut) != "internal_error" {
		t.Fatalf("save_review with unreadable guidelines = %v isErr=%v, want internal_error", saveOut, isErr)
	}
	if _, ok := api.store.Get("acme", "web", 1, api.head, "review"); ok {
		t.Fatal("review artifact stored despite guideline read failure")
	}
}

func TestBoundManifestFieldsTruncatesLongOmittedPaths(t *testing.T) {
	first := strings.Repeat("a/", 120) + "file.go"
	second := strings.Repeat("b/", 120) + "other.go"
	brief := review.ReviewBrief{
		PR: review.BriefPR{Title: "Title"},
		Sections: []review.BriefSection{{
			Name:    "diff",
			Omitted: []string{first, second},
		}},
	}
	boundManifestFields(&brief)
	omitted := brief.Sections[0].Omitted
	if len(omitted) != 2 {
		t.Fatalf("omitted = %d, want 2", len(omitted))
	}
	for index, path := range omitted {
		if len([]rune(path)) > manifestMaxOmittedPathRunes+1 {
			t.Fatalf("omitted[%d] = %d runes, want at most %d", index, len([]rune(path)), manifestMaxOmittedPathRunes+1)
		}
	}
	notes := strings.Join(brief.Notes, "\n")
	if !strings.Contains(notes, "omitted paths truncated") {
		t.Fatalf("notes = %q, want omitted path truncation note", notes)
	}
}

func TestCompactManifestRecordsFieldCuts(t *testing.T) {
	t.Run("inline guide", func(t *testing.T) {
		context := review.ResolvedContext{Source: "pr_description", Fallback: true}
		brief := review.ReviewBrief{
			Instructions: strings.Repeat("g", manifestBudget),
			Context:      context,
		}
		compactManifest(&brief, context, "")
		if size := manifestBytes(brief); size >= manifestBudget {
			t.Fatalf("manifest is %d bytes, want under %d", size, manifestBudget)
		}
		if !strings.Contains(brief.Instructions, "read_brief") {
			t.Fatalf("instructions = %q, want a reference to read_brief", brief.Instructions)
		}
	})

	t.Run("description", func(t *testing.T) {
		context := review.ResolvedContext{Source: "pr_description", Fallback: true}
		brief := review.ReviewBrief{
			PR:      review.BriefPR{Title: "Title", Description: strings.Repeat("d", manifestBudget)},
			Context: context,
		}
		compactManifest(&brief, context, "")
		if brief.PR.Description != "" {
			t.Fatalf("description survived compaction: %d chars", len(brief.PR.Description))
		}
		if notes := strings.Join(brief.Notes, "\n"); !strings.Contains(notes, "PR description omitted") {
			t.Fatalf("notes = %q, want description cut note", notes)
		}
	})

	t.Run("context preview", func(t *testing.T) {
		context := review.ResolvedContext{
			Source:  "entries",
			Entries: []contextstore.Entry{{ID: "C1", Source: "note", Title: "T", Body: strings.Repeat("c", manifestBudget)}},
		}
		brief := review.ReviewBrief{
			PR:      review.BriefPR{Title: "Title"},
			Context: context,
		}
		compactManifest(&brief, context, strings.Repeat("r", manifestBudget))
		if len(brief.Context.Entries) != 0 || len(brief.Context.Preview) == 0 {
			t.Fatalf("context was not replaced with a preview: %+v", brief.Context)
		}
		if notes := strings.Join(brief.Notes, "\n"); !strings.Contains(notes, "context replaced with a preview") {
			t.Fatalf("notes = %q, want context cut note", notes)
		}
	})
}

func TestMCPGuidelineFileReadFailureFailsReviewTools(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root ignores file permissions")
	}
	for _, rel := range []string{"AGENTS.md", ".skills/actions/SKILL.md"} {
		t.Run(rel, func(t *testing.T) {
			api := newTestAPI(t)
			briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
			if isErr {
				t.Fatalf("start_review error = %v", briefOut)
			}
			work := briefOut["worktree"].(string)
			target := filepath.Join(work, filepath.FromSlash(rel))
			if err := os.Chmod(target, 0o000); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = os.Chmod(target, 0o600) })
			if err := api.briefs.RemovePR("acme", "web", 1); err != nil {
				t.Fatal(err)
			}

			out, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
			if !isErr || toolErrorCode(t, out) != "internal_error" {
				t.Fatalf("start_review with unreadable %s = %v isErr=%v, want internal_error", rel, out, isErr)
			}
			if _, err := api.briefs.ReadSection("acme", "web", 1, "guidelines", 0, 1); err == nil {
				t.Fatalf("brief written despite unreadable %s", rel)
			}
			saveOut, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
				"repo": "acme/web", "number": 1, "headSHA": api.head,
				"verdict": map[string]any{"safeToMerge": true, "summary": "ok"},
				"findings": []any{map[string]any{
					"severity": "warning", "category": "correctness", "title": "Finding",
					"claim": "claim", "file": "README.md", "evidence": "head",
				}},
			})
			if !isErr || toolErrorCode(t, saveOut) != "internal_error" {
				t.Fatalf("save_review with unreadable %s = %v isErr=%v, want internal_error", rel, saveOut, isErr)
			}
			if _, ok := api.store.Get("acme", "web", 1, api.head, "review"); ok {
				t.Fatalf("review artifact stored despite unreadable %s", rel)
			}
		})
	}
}

func TestMCPStartReviewManifestBoundsOmittedAndTitle(t *testing.T) {
	api := newTestAPI(t)
	api.provider.title = strings.Repeat("Long PR title ", 100)
	var diffText strings.Builder
	for index := 0; index < 400; index++ {
		name := fmt.Sprintf("generated/very/long/path/component/file-%03d.ts", index)
		fmt.Fprintf(&diffText, "diff --git a/%s b/%s\n--- a/%s\n+++ b/%s\n@@ -1 +1 @@\n-old\n+new line %d padding padding padding padding padding padding padding\n", name, name, name, name, index)
	}
	api.provider.diff = diffText.String()
	briefOut, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{
		"repo": "acme/web", "number": 1, "effort": "low",
	})
	if isErr {
		t.Fatalf("start_review error = %v", briefOut)
	}
	encoded, _ := json.Marshal(briefOut)
	if len(encoded) >= manifestBudget {
		t.Fatalf("start_review result = %d bytes, want under %d", len(encoded), manifestBudget)
	}
	title := briefOut["pr"].(map[string]any)["title"].(string)
	if len([]rune(title)) > manifestMaxTitleRunes+1 {
		t.Fatalf("manifest title = %d runes, want at most %d", len([]rune(title)), manifestMaxTitleRunes+1)
	}
	var diffSection map[string]any
	for _, raw := range briefOut["sections"].([]any) {
		section := raw.(map[string]any)
		if section["name"] == "diff" {
			diffSection = section
		}
	}
	if diffSection == nil {
		t.Fatal("diff section missing from manifest")
	}
	omitted, _ := diffSection["omitted"].([]any)
	if len(omitted) > manifestMaxOmittedFiles {
		t.Fatalf("omitted list = %d entries, want at most %d", len(omitted), manifestMaxOmittedFiles)
	}
	notes, _ := json.Marshal(briefOut["notes"])
	if !strings.Contains(string(notes), "truncated") && !strings.Contains(string(notes), "trimmed") {
		t.Fatalf("manifest notes = %s, want truncation note", notes)
	}
}

func TestMCPSaveReviewCategorySchema(t *testing.T) {
	api := newTestAPI(t)
	raw, respond := api.server.mcp.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	if !respond {
		t.Fatal("tools/list did not respond")
	}
	var frame struct {
		Result struct {
			Tools []struct {
				Name        string         `json:"name"`
				InputSchema map[string]any `json:"inputSchema"`
			} `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(raw, &frame); err != nil {
		t.Fatalf("decode tools/list: %v", err)
	}
	want := []string{"security", "correctness", "design", "architecture", "conventions", "tests"}
	for _, tool := range frame.Result.Tools {
		if tool.Name != "save_review" {
			continue
		}
		props, _ := tool.InputSchema["properties"].(map[string]any)
		findings, _ := props["findings"].(map[string]any)
		items, _ := findings["items"].(map[string]any)
		itemProps, _ := items["properties"].(map[string]any)
		category, _ := itemProps["category"].(map[string]any)
		enum, _ := category["enum"].([]any)
		got := make([]string, len(enum))
		for index, value := range enum {
			got[index], _ = value.(string)
		}
		if strings.Join(got, ",") != strings.Join(want, ",") {
			t.Fatalf("category enum = %v, want %v", got, want)
		}
		for _, value := range got {
			if value == "risk" {
				t.Fatal("category enum still lists legacy risk")
			}
		}
		return
	}
	t.Fatal("save_review tool not listed")
}

func TestMCPSaveReviewNormalizesLegacyRiskCategory(t *testing.T) {
	api := newTestAPI(t)
	if _, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1}); isErr {
		t.Fatal("start_review failed")
	}
	out, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict": map[string]any{"safeToMerge": true, "summary": "ok"},
		"findings": []any{map[string]any{
			"severity": "warning", "category": "risk", "title": "Legacy finding",
			"claim": "claim", "file": "README.md", "evidence": "head",
		}},
	})
	if isErr {
		t.Fatalf("save_review error = %v", out)
	}
	if int(out["kept"].(float64)) != 1 || int(out["dropped"].(float64)) != 0 {
		t.Fatalf("save_review counts = %v", out)
	}
	stored, ok := api.store.Get("acme", "web", 1, api.head, "review")
	if !ok || stored.Review == nil || len(stored.Review.Findings) != 1 {
		t.Fatalf("stored = %+v ok = %v", stored, ok)
	}
	if stored.Review.Findings[0].Category != review.CategoryCorrectness {
		t.Fatalf("category = %q, want correctness", stored.Review.Findings[0].Category)
	}
}
