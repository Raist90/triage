package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/checkpoint"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/review"
)

func TestOwnerCheckpointAndDelta(t *testing.T) {
	old := strings.Repeat("a", 40)
	head := testHeadSHA
	base := testBaseSHA
	var currentHead, currentBase, author atomic.Value
	currentHead.Store(old)
	currentBase.Store(base)
	author.Store("viewer")
	var comparisonMode atomic.Value
	comparisonMode.Store("")
	var baseUnavailable atomic.Bool
	baseUnavailable.Store(true)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(r.URL.Path, "/compare/") {
			if strings.Contains(r.URL.Path, base+"...") {
				if baseUnavailable.Load() {
					w.WriteHeader(http.StatusServiceUnavailable)
					return
				}
				fmt.Fprintf(w, `{"merge_base_commit":{"sha":%q}}`, base)
				return
			}
			switch comparisonMode.Load().(string) {
			case "missing":
				w.WriteHeader(http.StatusNotFound)
			case "move":
				currentHead.Store(strings.Repeat("f", 40))
				fmt.Fprintf(w, `{"status":"ahead","ahead_by":1,"merge_base_commit":{"sha":%q},"files":[]}`, old)
			case "diverged":
				fmt.Fprintf(w, `{"status":"diverged","behind_by":1,"ahead_by":1,"merge_base_commit":{"sha":%q}}`, base)
			default:
				fmt.Fprintf(w, `{"status":"ahead","ahead_by":1,"merge_base_commit":{"sha":%q},"files":[{"filename":"new.go","previous_filename":"old.go","status":"renamed","additions":1,"deletions":1,"patch":"@@ -1 +1 @@\n-old\n+new"}]}`, old)
			}
			return
		}
		fmt.Fprintf(w, `{"data":{"viewer":{"login":"viewer"},"repository":{"pullRequest":{"number":1,"state":"OPEN","headRefOid":%q,"baseRefName":"main","baseRefOid":%q,"author":{"login":%q},"repository":{"nameWithOwner":"Acme/Web"}}}}}`,
			currentHead.Load(), currentBase.Load(), author.Load())
	}))
	defer provider.Close()

	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "Acme", Name: "Web"}}
	checkpoints := checkpoint.New(t.TempDir())
	server := NewServer(cfg, cache.New(t.TempDir()), github.NewClientWithBaseURL("test", provider.URL+"/graphql", provider.URL), nil, nil, checkpoints, nil, nil, "token", nil)
	handler := server.Handler()
	request := func(method, path string, body any) *httptest.ResponseRecorder {
		t.Helper()
		var payload []byte
		if body != nil {
			payload, _ = json.Marshal(body)
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(payload))
		req.Header.Set("Authorization", "Bearer token")
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	const route = "/pr/Acme/Web/1"
	save := func(sha string) *httptest.ResponseRecorder {
		return request(http.MethodPost, route+"/checkpoint", checkpoint.Revision{HeadSHA: sha, BaseBranch: "main", BaseSHA: base})
	}
	remove := func(sha string) *httptest.ResponseRecorder {
		return request(http.MethodDelete, route+"/checkpoint", checkpoint.Revision{HeadSHA: sha, BaseBranch: "main", BaseSHA: base})
	}

	if got := request(http.MethodGet, route, nil); got.Code != 200 || !strings.Contains(got.Body.String(), `"status":"absent"`) {
		t.Fatalf("first pass: %d %s", got.Code, got.Body)
	}
	var simultaneous sync.WaitGroup
	var responses [2]*httptest.ResponseRecorder
	for index := range responses {
		simultaneous.Go(func() { responses[index] = save(old) })
	}
	simultaneous.Wait()
	for _, response := range responses {
		if response.Code != 200 || response.Body.String() != responses[0].Body.String() {
			t.Fatalf("concurrent saves were not idempotent: %d %s", response.Code, response.Body)
		}
	}
	if strings.Contains(responses[0].Body.String(), "mergeBaseSHA") {
		t.Fatalf("checkpoint should survive a transient compare failure: %s", responses[0].Body)
	}
	for range 2 {
		if got := remove(old); got.Code != 200 || !strings.Contains(got.Body.String(), `"status":"absent"`) {
			t.Fatalf("undo checkpoint: %d %s", got.Code, got.Body)
		}
	}
	if got := request(http.MethodGet, route, nil); got.Code != 200 || !strings.Contains(got.Body.String(), `"status":"absent"`) {
		t.Fatalf("read after undo: %d %s", got.Code, got.Body)
	}
	if got := save(old); got.Code != 200 {
		t.Fatalf("save after undo: %d %s", got.Code, got.Body)
	}

	currentHead.Store(head)
	if stale := remove(old); stale.Code != 409 {
		t.Fatalf("stale undo: %d %s", stale.Code, stale.Body)
	}
	if stale := save(old); stale.Code != 409 {
		t.Fatalf("stale save: %d %s", stale.Code, stale.Body)
	}
	if got := request(http.MethodGet, route, nil); got.Code != 200 || !strings.Contains(got.Body.String(), `"status":"superseded"`) {
		t.Fatalf("new push: %d %s", got.Code, got.Body)
	}
	delta := func() *httptest.ResponseRecorder {
		return request(http.MethodGet, route+"/checkpoint/diff?from="+old+"&to="+head, nil)
	}
	if got := delta(); got.Code != 200 || !strings.Contains(got.Body.String(), "comparison base could not be verified") {
		t.Fatalf("unavailable comparison base: %d %s", got.Code, got.Body)
	}
	baseUnavailable.Store(false)
	comparisonMode.Store("missing")
	if got := delta(); got.Code != 200 || !strings.Contains(got.Body.String(), "could not verify") {
		t.Fatalf("missing checkpoint commit: %d %s", got.Code, got.Body)
	}
	comparisonMode.Store("diverged")
	if got := delta(); got.Code != 200 || !strings.Contains(got.Body.String(), "could not verify") {
		t.Fatalf("divergent history: %d %s", got.Code, got.Body)
	}
	head = strings.Repeat("d", 40)
	currentHead.Store(head)
	request(http.MethodGet, route+"?refresh=1", nil)
	comparisonMode.Store("")
	if got := delta(); got.Code != 200 || !strings.Contains(got.Body.String(), `"oldPath":"old.go"`) || !strings.Contains(got.Body.String(), `"commits":1`) {
		t.Fatalf("fast-forward rename: %d %s", got.Code, got.Body)
	}
	currentBase.Store(strings.Repeat("e", 40))
	request(http.MethodGet, route+"?refresh=1", nil)
	if got := delta(); got.Code != 200 || !strings.Contains(got.Body.String(), "target branch changed") {
		t.Fatalf("target changed: %d %s", got.Code, got.Body)
	}
	currentBase.Store(base)
	head = strings.Repeat("e", 40)
	currentHead.Store(head)
	request(http.MethodGet, route+"?refresh=1", nil)
	comparisonMode.Store("move")
	if got := delta(); got.Code != 409 {
		t.Fatalf("head moved while loading: %d %s", got.Code, got.Body)
	}
	author.Store("other")
	if forbidden := save(head); forbidden.Code != 403 {
		t.Fatalf("unowned save: %d %s", forbidden.Code, forbidden.Body)
	}
}

func TestCompleteReviewDeltaRequiresFullPatches(t *testing.T) {
	complete := github.ComparedFile{Path: "file.go", Status: "modified", Additions: 1, Deletions: 1, Patch: "@@ -1 +1 @@\n-old\n+new"}
	truncated := complete
	truncated.Patch = "@@ -1 +1 @@\n-old"
	missing := complete
	missing.Patch = ""
	empty := []github.ComparedFile{}
	capped := make([]github.ComparedFile, 300)
	for _, test := range []struct {
		name  string
		files *[]github.ComparedFile
		ok    bool
	}{
		{"complete", &[]github.ComparedFile{complete}, true},
		{"empty", &empty, true},
		{"truncated", &[]github.ComparedFile{truncated}, false},
		{"missing patch", &[]github.ComparedFile{missing}, false},
		{"file cap", &capped, false},
		{"missing list", nil, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			if _, ok := completeDelta(test.files); ok != test.ok {
				t.Fatalf("complete = %v, want %v", ok, test.ok)
			}
		})
	}
}

func TestOwnerSummaryOnlyUsesCurrentHeadReview(t *testing.T) {
	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "Acme", Name: "Web"}}
	artifacts := actions.NewStore(t.TempDir())
	server := NewServer(cfg, nil, nil, artifacts, nil, checkpoint.New(t.TempDir()), nil, nil, "token", nil)
	document := &review.Review{Findings: []review.Finding{{Severity: review.SeverityBlocking}}}
	result := github.ListResult{
		Viewer: github.Viewer{Login: "viewer"},
		PRs:    []github.PR{{Repo: "acme/web", Number: 1, Author: "Viewer", HeadSHA: testHeadSHA}},
	}
	for _, sha := range []string{testBaseSHA, testHeadSHA} {
		if err := artifacts.Put("Acme", "Web", 1, actions.Artifact{ActionID: actions.ActionReview, SHA: sha, Review: document}); err != nil {
			t.Fatal(err)
		}
		summary := server.ownerSummaries(result)["acme/web#1"]
		if summary.Progress.Status != "absent" {
			t.Fatalf("Review advanced checkpoint: %+v", summary.Progress)
		}
		if sha == testBaseSHA && summary.CurrentReview != nil {
			t.Fatalf("stale Review used: %+v", summary.CurrentReview)
		}
		if sha == testHeadSHA && (summary.CurrentReview == nil || summary.CurrentReview.Blocking != 1) {
			t.Fatalf("current Review missing: %+v", summary.CurrentReview)
		}
	}
}

func TestTriageArtifactsState(t *testing.T) {
	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "Acme", Name: "Web"}}
	artifacts := actions.NewStore(t.TempDir())
	server := NewServer(cfg, nil, nil, artifacts, nil, checkpoint.New(t.TempDir()), nil, nil, "token", nil)
	result := github.ListResult{
		PRs: []github.PR{
			{Repo: "acme/web", Number: 1, HeadSHA: testHeadSHA},
			{Repo: "acme/web", Number: 2, HeadSHA: testHeadSHA},
			{Repo: "acme/web", Number: 3, HeadSHA: testHeadSHA},
			{Repo: "other/repo", Number: 4, HeadSHA: testHeadSHA},
		},
	}
	put := func(number int, sha, action string, document *review.Review) {
		t.Helper()
		if err := artifacts.Put("Acme", "Web", number, actions.Artifact{ActionID: action, SHA: sha, Review: document}); err != nil {
			t.Fatal(err)
		}
	}
	document := &review.Review{}
	put(1, testHeadSHA, actions.ActionReview, document)
	put(1, testBaseSHA, actions.ActionReview, document)
	put(1, testBaseSHA, actions.ActionExplain, nil)
	put(2, testBaseSHA, actions.ActionReview, document)
	put(3, testHeadSHA, actions.ActionReview, nil)

	states := server.triageArtifacts(result)
	if got := states["acme/web#1"]; got.Review != "current" || got.Explain != "stale" {
		t.Fatalf("PR 1 = %+v, want current review and stale explain", got)
	}
	if got := states["acme/web#2"]; got.Review != "stale" || got.Explain != "none" {
		t.Fatalf("PR 2 = %+v, want stale review and no explain", got)
	}
	if got := states["acme/web#3"]; got.Review != "none" || got.Explain != "none" {
		t.Fatalf("PR 3 = %+v, want no artifacts", got)
	}
	if _, ok := states["other/repo#4"]; ok {
		t.Fatalf("untracked repo present: %+v", states)
	}
}

func TestArtifactStateClassifierTreatsNilReviewAsNone(t *testing.T) {
	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "Acme", Name: "Web"}}
	artifacts := actions.NewStore(t.TempDir())
	server := NewServer(cfg, nil, nil, artifacts, nil, checkpoint.New(t.TempDir()), nil, nil, "token", nil)
	for _, test := range []struct {
		name   string
		number int
		sha    string
	}{
		{"current head", 1, testHeadSHA},
		{"stale head", 2, testBaseSHA},
	} {
		t.Run(test.name, func(t *testing.T) {
			if err := artifacts.Put("Acme", "Web", test.number, actions.Artifact{ActionID: actions.ActionReview, SHA: test.sha}); err != nil {
				t.Fatal(err)
			}
			result := github.ListResult{
				Viewer: github.Viewer{Login: "viewer"},
				PRs:    []github.PR{{Repo: "acme/web", Number: test.number, Author: "Viewer", HeadSHA: testHeadSHA}},
			}
			key := fmt.Sprintf("acme/web#%d", test.number)
			if got := server.triageArtifacts(result)[key].Review; got != "none" {
				t.Fatalf("triageArtifacts review = %q, want none", got)
			}
			if got := server.reviewStatus("Acme", "Web", test.number, testHeadSHA); got != "none" {
				t.Fatalf("reviewStatus = %q, want none", got)
			}
			if got := server.ownerSummaries(result)[key].CurrentReview; got != nil {
				t.Fatalf("ownerSummaries current review = %+v, want nil", got)
			}
		})
	}
}
