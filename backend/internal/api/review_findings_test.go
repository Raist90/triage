package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/review"
)

type findingFixture struct {
	head      string
	submitted string
	reviews   string
	draft     string
	diff      string

	mu      sync.Mutex
	created []byte
}

func newFindingAPI(t *testing.T, fixture *findingFixture) (*Server, *actions.Store) {
	t.Helper()
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		switch {
		case path == "/graphql":
			fmt.Fprintf(w, `{"data":{"viewer":{"login":"viewer"},"repository":{"pullRequest":{"number":1,"title":"Test","url":"https://github.com/Acme/Web/pull/1","state":"OPEN","isDraft":false,"headRefName":"feat","headRefOid":%q,"baseRefName":"main","baseRefOid":"base","author":{"login":"author"},"repository":{"nameWithOwner":"Acme/Web"}}}}}`, fixture.head)
		case strings.HasSuffix(path, "/reviews") && r.Method == http.MethodPost:
			body, _ := io.ReadAll(r.Body)
			fixture.mu.Lock()
			fixture.created = body
			fixture.mu.Unlock()
			fmt.Fprint(w, `{"id":42}`)
		case strings.Contains(path, "/reviews/") && strings.HasSuffix(path, "/comments"):
			fmt.Fprint(w, fixture.draft)
		case strings.HasSuffix(path, "/comments"):
			fmt.Fprint(w, fixture.submitted)
		case strings.HasSuffix(path, "/reviews"):
			fmt.Fprint(w, fixture.reviews)
		default:
			w.Header().Set("ETag", `"diff-1"`)
			w.Header().Set("Content-Type", "text/plain")
			fmt.Fprint(w, fixture.diff)
		}
	}))
	t.Cleanup(provider.Close)

	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "Acme", Name: "Web"}}
	store := actions.NewStore(t.TempDir())
	server := NewServer(
		cfg,
		cache.New(t.TempDir()),
		github.NewClientWithBaseURL("test", provider.URL+"/graphql", provider.URL),
		store,
		nil, nil, nil, nil,
		"token",
		nil,
	)
	return server, store
}

func dismissRequest(t *testing.T, server *Server, findingID string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var payload []byte
	if body != nil {
		payload, _ = json.Marshal(body)
	}
	req := httptest.NewRequest(http.MethodPatch, "/pr/Acme/Web/1/review/findings/"+findingID, bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer token")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	server.Handler().ServeHTTP(rec, req)
	return rec
}

func seedFindingReview(t *testing.T, store *actions.Store, sha string, findings []review.Finding) {
	t.Helper()
	artifact := actions.Artifact{
		ActionID:  "review",
		SHA:       sha,
		CreatedAt: time.Now().UTC(),
		Origin:    "mcp",
		Review: &review.Review{
			Verdict:  review.Verdict{SafeToMerge: false, Summary: "Needs work."},
			Findings: findings,
		},
	}
	if err := store.Put("Acme", "Web", 1, artifact); err != nil {
		t.Fatal(err)
	}
}

func activeFindings(store *actions.Store, sha string) []review.Finding {
	artifact, ok := store.Get("Acme", "Web", 1, sha, "review")
	if !ok || artifact.Review == nil {
		return nil
	}
	return artifact.Review.Findings
}

func TestSetFindingDismissedFlipsTheFlagAndRestores(t *testing.T) {
	fixture := &findingFixture{head: testHeadSHA, submitted: "[]", reviews: "[]", draft: "[]"}
	server, store := newFindingAPI(t, fixture)
	seedFindingReview(t, store, testHeadSHA, []review.Finding{
		{ID: "F1", Severity: review.SeverityBlocking, Category: review.CategoryCorrectness, Title: "One", Claim: "c", File: "README.md", Line: 1, Anchored: true},
		{ID: "F2", Severity: review.SeverityWarning, Category: review.CategoryTests, Title: "Two", Claim: "c", File: "README.md", Line: 1, Anchored: true},
	})

	dismissed := dismissRequest(t, server, "F1", map[string]any{"dismissed": true})
	if dismissed.Code != http.StatusOK || !strings.Contains(dismissed.Body.String(), `"findingID":"F1"`) || !strings.Contains(dismissed.Body.String(), `"dismissed":true`) {
		t.Fatalf("dismiss: %d %s", dismissed.Code, dismissed.Body)
	}
	findings := activeFindings(store, testHeadSHA)
	if !findings[0].Dismissed || findings[1].Dismissed {
		t.Fatalf("findings after dismiss = %+v, want only F1 dismissed", findings)
	}

	restored := dismissRequest(t, server, "F1", map[string]any{"dismissed": false})
	if restored.Code != http.StatusOK || !strings.Contains(restored.Body.String(), `"dismissed":false`) {
		t.Fatalf("restore: %d %s", restored.Code, restored.Body)
	}
	findings = activeFindings(store, testHeadSHA)
	if findings[0].Dismissed {
		t.Fatalf("findings after restore = %+v, want F1 active", findings)
	}
}

func TestSetFindingDismissedValidationAndStaleness(t *testing.T) {
	t.Run("missing body field", func(t *testing.T) {
		fixture := &findingFixture{head: testHeadSHA, submitted: "[]", reviews: "[]", draft: "[]"}
		server, store := newFindingAPI(t, fixture)
		seedFindingReview(t, store, testHeadSHA, []review.Finding{{ID: "F1", Severity: review.SeverityWarning, Anchored: true}})
		rec := dismissRequest(t, server, "F1", map[string]any{})
		if rec.Code != http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), `"code":"bad_request"`) {
			t.Fatalf("missing dismissed: %d %s", rec.Code, rec.Body)
		}
	})

	t.Run("unknown finding", func(t *testing.T) {
		fixture := &findingFixture{head: testHeadSHA, submitted: "[]", reviews: "[]", draft: "[]"}
		server, store := newFindingAPI(t, fixture)
		seedFindingReview(t, store, testHeadSHA, []review.Finding{{ID: "F1", Severity: review.SeverityWarning, Anchored: true}})
		rec := dismissRequest(t, server, "F9", map[string]any{"dismissed": true})
		if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"code":"not_found"`) {
			t.Fatalf("unknown finding: %d %s", rec.Code, rec.Body)
		}
	})

	t.Run("stale review", func(t *testing.T) {
		fixture := &findingFixture{head: "newhead", submitted: "[]", reviews: "[]", draft: "[]"}
		server, store := newFindingAPI(t, fixture)
		seedFindingReview(t, store, "oldhead", []review.Finding{{ID: "F1", Severity: review.SeverityWarning, Anchored: true}})
		rec := dismissRequest(t, server, "F1", map[string]any{"dismissed": true})
		if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"code":"review_stale"`) {
			t.Fatalf("stale review: %d %s", rec.Code, rec.Body)
		}
	})

	t.Run("no review artifact", func(t *testing.T) {
		fixture := &findingFixture{head: testHeadSHA, submitted: "[]", reviews: "[]", draft: "[]"}
		server, _ := newFindingAPI(t, fixture)
		rec := dismissRequest(t, server, "F1", map[string]any{"dismissed": true})
		if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"code":"not_found"`) {
			t.Fatalf("missing review: %d %s", rec.Code, rec.Body)
		}
	})
}

func TestSetFindingDismissedBlocksLiveCommentsOnly(t *testing.T) {
	liveComment := func(line string) string {
		return `[{"id":1,"body":"<!-- triage:finding:F1 -->\n\n**[warning] One**","path":"README.md","line":` + line + `,"original_line":1,"side":"RIGHT","commit_id":"` + testHeadSHA + `","created_at":"2026-06-15T10:00:00Z","diff_hunk":"@@ -1 +1 @@\n-base\n+head","user":{"login":"viewer"}}]`
	}
	cases := []struct {
		name      string
		submitted string
		reviews   string
		draft     string
		wantCode  int
	}{
		{name: "submitted live comment blocks", submitted: liveComment("1"), reviews: "[]", draft: "[]", wantCode: http.StatusConflict},
		{name: "outdated comment does not block", submitted: liveComment("null"), reviews: "[]", draft: "[]", wantCode: http.StatusOK},
		{name: "pending draft comment blocks", submitted: "[]", reviews: `[{"id":9,"state":"PENDING"}]`, draft: liveComment("1"), wantCode: http.StatusConflict},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fixture := &findingFixture{head: testHeadSHA, submitted: tc.submitted, reviews: tc.reviews, draft: tc.draft}
			server, store := newFindingAPI(t, fixture)
			seedFindingReview(t, store, testHeadSHA, []review.Finding{
				{ID: "F1", Severity: review.SeverityBlocking, Category: review.CategoryCorrectness, Title: "One", Claim: "c", File: "README.md", Line: 1, Anchored: true},
			})
			rec := dismissRequest(t, server, "F1", map[string]any{"dismissed": true})
			if rec.Code != tc.wantCode {
				t.Fatalf("dismiss = %d %s, want %d", rec.Code, rec.Body, tc.wantCode)
			}
			if tc.wantCode == http.StatusConflict && !strings.Contains(rec.Body.String(), `"code":"conflict"`) {
				t.Fatalf("conflict body = %s", rec.Body)
			}
			if tc.wantCode == http.StatusOK && !activeFindings(store, testHeadSHA)[0].Dismissed {
				t.Fatal("finding was not dismissed after outdated-comment dismissal")
			}
		})
	}
}

func TestPublishReviewDraftSkipsDismissedFindings(t *testing.T) {
	diff := "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-base\n+head\n"
	fixture := &findingFixture{head: testHeadSHA, submitted: "[]", reviews: "[]", draft: "[]", diff: diff}
	server, store := newFindingAPI(t, fixture)
	seedFindingReview(t, store, testHeadSHA, []review.Finding{
		{ID: "F1", Severity: review.SeverityWarning, Category: review.CategoryCorrectness, Title: "Active", Claim: "c", File: "README.md", Line: 1, Anchored: true},
		{ID: "F2", Severity: review.SeverityBlocking, Category: review.CategoryCorrectness, Title: "Dismissed", Claim: "c", File: "README.md", Line: 1, Anchored: true, Dismissed: true},
		{ID: "F3", Severity: review.SeverityPraise, Category: review.CategoryCorrectness, Title: "Praise", Claim: "c", File: "README.md", Line: 1, Anchored: true},
	})

	req := httptest.NewRequest(http.MethodPost, "/pr/Acme/Web/1/review/draft", strings.NewReader(`{"replace":false}`))
	req.Header.Set("Authorization", "Bearer token")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	server.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"comments":1`) {
		t.Fatalf("publish: %d %s", rec.Code, rec.Body)
	}
	fixture.mu.Lock()
	created := fixture.created
	fixture.mu.Unlock()
	var payload struct {
		Comments []struct {
			Body string `json:"body"`
		} `json:"comments"`
	}
	if err := json.Unmarshal(created, &payload); err != nil {
		t.Fatalf("decode created review: %v (%s)", err, created)
	}
	if len(payload.Comments) != 1 || !strings.Contains(payload.Comments[0].Body, "<!-- triage:finding:F1 -->") {
		t.Fatalf("published comments = %+v, want only F1", payload.Comments)
	}

	seedFindingReview(t, store, testHeadSHA, []review.Finding{
		{ID: "F1", Severity: review.SeverityWarning, Category: review.CategoryCorrectness, Title: "Dismissed", Claim: "c", File: "README.md", Line: 1, Anchored: true, Dismissed: true},
	})
	emptyReq := httptest.NewRequest(http.MethodPost, "/pr/Acme/Web/1/review/draft", strings.NewReader(`{"replace":false}`))
	emptyReq.Header.Set("Authorization", "Bearer token")
	emptyReq.Header.Set("Content-Type", "application/json")
	emptyRec := httptest.NewRecorder()
	server.Handler().ServeHTTP(emptyRec, emptyReq)
	if emptyRec.Code != http.StatusUnprocessableEntity || !strings.Contains(emptyRec.Body.String(), "no findings that can be published") {
		t.Fatalf("all dismissed publish: %d %s", emptyRec.Code, emptyRec.Body)
	}
}
