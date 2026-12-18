package api

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/review"
)

func decodeReviewBody(t *testing.T, body []byte) review.Review {
	t.Helper()
	var out review.Review
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatalf("decode review: %v (%s)", err, body)
	}
	return out
}

func TestDismissAndRestoreFindingRoutes(t *testing.T) {
	api := newTestAPI(t)
	doc := review.Review{
		Verdict: review.Verdict{SafeToMerge: false, Summary: "Needs work."},
		Findings: []review.Finding{
			{ID: "F1", Severity: review.SeverityBlocking, Category: review.CategoryRisk, Title: "Skipped commit", Claim: "The early return skips commit.", File: "src/app.ts", Line: 1, Anchored: true},
			{ID: "F2", Severity: review.SeverityWarning, Category: review.CategoryRisk, Title: "Slow query", Claim: "Query scans all rows.", File: "src/db.ts", Line: 2, Anchored: true},
		},
	}
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: api.head, CreatedAt: time.Now().UTC(), Review: &doc}); err != nil {
		t.Fatal(err)
	}

	res := serveRequest(api.server.Handler(), http.MethodPost, "/pr/acme/web/1/review/findings/F1/dismiss", "", "Bearer token")
	if res.Code != http.StatusOK {
		t.Fatalf("dismiss status = %d, body = %s", res.Code, res.Body.String())
	}
	dismissed := decodeReviewBody(t, res.Body.Bytes())
	if len(dismissed.Findings) != 1 || dismissed.Findings[0].ID != "F2" {
		t.Fatalf("findings after dismiss = %+v, want only F2", dismissed.Findings)
	}
	if len(dismissed.Dismissed) != 1 {
		t.Fatalf("dismissed = %+v, want one entry", dismissed.Dismissed)
	}
	entry := dismissed.Dismissed[0]
	if entry.Key == "" || entry.Finding.ID != "F1" || entry.Finding.Title != "Skipped commit" {
		t.Fatalf("dismissed entry = %+v", entry)
	}
	if entry.HeadSHA != api.head || entry.CheckedHead != api.head || entry.InvalidatedHead != "" {
		t.Fatalf("dismissed head fields = %+v", entry)
	}
	if dismissed.Verdict.SafeToMerge {
		t.Fatal("dismissal alone must not flip the model's unsafe verdict")
	}
	ledger, err := api.dismissals.List("acme", "web", 1)
	if err != nil || len(ledger) != 1 || ledger[0].Key != entry.Key {
		t.Fatalf("ledger = %+v err=%v", ledger, err)
	}

	// Unknown finding writes nothing.
	res = serveRequest(api.server.Handler(), http.MethodPost, "/pr/acme/web/1/review/findings/F99/dismiss", "", "Bearer token")
	if res.Code != http.StatusNotFound {
		t.Fatalf("unknown dismiss status = %d, body = %s", res.Code, res.Body.String())
	}
	ledger, _ = api.dismissals.List("acme", "web", 1)
	if len(ledger) != 1 {
		t.Fatalf("unknown dismiss changed ledger: %+v", ledger)
	}

	// A second dismiss of the same key refreshes its snapshot and clears expiry.
	if _, err := api.dismissals.Update("acme", "web", 1, func(entries []review.DismissedFinding) ([]review.DismissedFinding, error) {
		entries[0].InvalidatedHead = "oldhead"
		return entries, nil
	}); err != nil {
		t.Fatal(err)
	}
	refreshedDoc := review.Review{
		Verdict: review.Verdict{SafeToMerge: false, Summary: "Needs work."},
		Findings: []review.Finding{
			{ID: "F1", Key: entry.Key, Severity: review.SeverityBlocking, Category: review.CategoryRisk, Title: "Skipped commit", Claim: "The early return skips commit.", File: "src/app.ts", Line: 12, Anchored: true},
		},
	}
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: api.head, CreatedAt: time.Now().UTC(), Review: &refreshedDoc}); err != nil {
		t.Fatal(err)
	}
	res = serveRequest(api.server.Handler(), http.MethodPost, "/pr/acme/web/1/review/findings/F1/dismiss", "", "Bearer token")
	if res.Code != http.StatusOK {
		t.Fatalf("refresh dismiss status = %d, body = %s", res.Code, res.Body.String())
	}
	refreshed := decodeReviewBody(t, res.Body.Bytes())
	if len(refreshed.Dismissed) != 1 || refreshed.Dismissed[0].Key != entry.Key || refreshed.Dismissed[0].Finding.Line != 12 {
		t.Fatalf("refreshed dismissed = %+v", refreshed.Dismissed)
	}
	ledger, _ = api.dismissals.List("acme", "web", 1)
	if len(ledger) != 1 || ledger[0].InvalidatedHead != "" || ledger[0].Finding.Line != 12 {
		t.Fatalf("refreshed ledger = %+v", ledger)
	}

	// Restore removes ledger and artifact entries without reinserting findings.
	res = serveRequest(api.server.Handler(), http.MethodDelete, "/pr/acme/web/1/review/dismissed/"+entry.Key, "", "Bearer token")
	if res.Code != http.StatusOK {
		t.Fatalf("restore status = %d, body = %s", res.Code, res.Body.String())
	}
	restored := decodeReviewBody(t, res.Body.Bytes())
	if len(restored.Dismissed) != 0 || len(restored.Findings) != 0 {
		t.Fatalf("restored review = %+v, want no findings or dismissals", restored)
	}
	ledger, _ = api.dismissals.List("acme", "web", 1)
	if len(ledger) != 0 {
		t.Fatalf("ledger after restore = %+v, want empty", ledger)
	}
	res = serveRequest(api.server.Handler(), http.MethodDelete, "/pr/acme/web/1/review/dismissed/K99", "", "Bearer token")
	if res.Code != http.StatusNotFound {
		t.Fatalf("unknown restore status = %d, body = %s", res.Code, res.Body.String())
	}
}

func TestDismissFindingStaleAndUnknownWriteNothing(t *testing.T) {
	api := newTestAPI(t)
	oldDoc := review.Review{
		Verdict:  review.Verdict{SafeToMerge: false},
		Findings: []review.Finding{{ID: "F1", Severity: review.SeverityWarning, Category: review.CategoryRisk, Title: "One", Claim: "claim", File: "README.md", Line: 1, Anchored: true}},
	}
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: "oldsha", CreatedAt: time.Now().UTC(), Review: &oldDoc}); err != nil {
		t.Fatal(err)
	}
	res := serveRequest(api.server.Handler(), http.MethodPost, "/pr/acme/web/1/review/findings/F1/dismiss", "", "Bearer token")
	if res.Code != http.StatusConflict {
		t.Fatalf("stale dismiss status = %d, body = %s", res.Code, res.Body.String())
	}
	ledger, err := api.dismissals.List("acme", "web", 1)
	if err != nil || len(ledger) != 0 {
		t.Fatalf("stale dismiss wrote ledger: %+v err=%v", ledger, err)
	}

	current := oldDoc
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: api.head, CreatedAt: time.Now().UTC(), Review: &current}); err != nil {
		t.Fatal(err)
	}
	res = serveRequest(api.server.Handler(), http.MethodPost, "/pr/acme/web/1/review/findings/F9/dismiss", "", "Bearer token")
	if res.Code != http.StatusNotFound {
		t.Fatalf("unknown dismiss status = %d, body = %s", res.Code, res.Body.String())
	}
	ledger, _ = api.dismissals.List("acme", "web", 1)
	if len(ledger) != 0 {
		t.Fatalf("unknown dismiss wrote ledger: %+v", ledger)
	}
	stored, ok := api.store.Get("acme", "web", 1, api.head, "review")
	if !ok || stored.Review == nil || len(stored.Review.Findings) != 1 {
		t.Fatalf("unknown dismiss changed artifact: %+v ok=%v", stored, ok)
	}
}

func TestDismissBlockingFindingStopsForcingUnsafe(t *testing.T) {
	api := newTestAPI(t)
	doc := review.Review{
		Verdict: review.Verdict{SafeToMerge: false, Overridden: true, Summary: "Needs work."},
		Findings: []review.Finding{
			{ID: "F1", Key: "K1", Severity: review.SeverityBlocking, Category: review.CategoryRisk, Title: "One", Claim: "claim", File: "README.md", Line: 1, Anchored: true},
		},
	}
	if err := api.store.Put("acme", "web", 1, actions.Artifact{ActionID: "review", SHA: api.head, CreatedAt: time.Now().UTC(), Review: &doc}); err != nil {
		t.Fatal(err)
	}
	res := serveRequest(api.server.Handler(), http.MethodPost, "/pr/acme/web/1/review/findings/F1/dismiss", "", "Bearer token")
	if res.Code != http.StatusOK {
		t.Fatalf("dismiss status = %d, body = %s", res.Code, res.Body.String())
	}
	out := decodeReviewBody(t, res.Body.Bytes())
	if !out.Verdict.SafeToMerge {
		t.Fatalf("verdict after dismissing blocking finding = %+v, want safe", out.Verdict)
	}
}
