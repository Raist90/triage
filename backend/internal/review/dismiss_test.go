package review

import (
	"strings"
	"testing"
)

func TestMatchesDismissalSurvivesCaseWhitespaceAndLineChanges(t *testing.T) {
	dismissed := DismissedFinding{
		Key: "K1",
		Finding: Finding{
			ID:       "F7",
			Key:      "K1",
			Severity: SeverityBlocking,
			Category: CategoryRisk,
			Title:    "Skipped commit",
			Claim:    "The early return skips commit.",
			File:     "src/app.ts",
			Line:     99,
		},
	}
	candidate := Finding{
		ID:       "F2",
		Severity: SeverityWarning,
		Category: CategoryRisk,
		Title:    "  skipped   COMMIT ",
		Claim:    "the early return SKIPS commit.",
		File:     "src/app.ts",
		Line:     3,
	}
	if !MatchesDismissal(candidate, dismissed) {
		t.Fatal("case, whitespace and line changes must still match")
	}
	candidate.Category = CategoryTests
	candidate.Title = "Different concern"
	candidate.Claim = "Another claim entirely."
	if MatchesDismissal(candidate, dismissed) {
		t.Fatal("unrelated finding on the same file must not match")
	}

	byKey := Finding{Key: "K1", Title: "Reworded", Claim: "Reworded", File: "other.go", Category: CategoryDesign}
	if !MatchesDismissal(byKey, dismissed) {
		t.Fatal("a non-empty matching key must match")
	}
}

func TestDismissedBlockingStopsForcingVerdictUnsafe(t *testing.T) {
	blocking := Finding{
		ID: "F1", Severity: SeverityBlocking, Category: CategoryRisk,
		Title: "Skipped commit", Claim: "The early return skips commit.",
		File: "api/checkout.go", Evidence: checkoutEvidence,
	}
	entry := DismissedFinding{Key: "K1", Finding: blocking}
	out := Sanitize(Review{
		Verdict:  Verdict{SafeToMerge: true, Summary: "ok"},
		Findings: []Finding{blocking},
	}, fixtureGrounding())
	if out.Verdict.SafeToMerge {
		t.Fatal("blocking finding must force safeToMerge false before dismissal")
	}
	kept := make([]Finding, 0)
	for _, finding := range out.Findings {
		if !MatchesDismissal(finding, entry) {
			kept = append(kept, finding)
		}
	}
	out.Findings = kept
	ApplyVerdictRule(&out)
	if !out.Verdict.SafeToMerge {
		t.Fatal("dismissed blocking finding must stop forcing safeToMerge false")
	}
}

func TestAssignFindingKeysCarriesAndAllocates(t *testing.T) {
	prior := []Finding{{Key: "K2", File: "a.go", Category: CategoryRisk, Title: "Old", Claim: "claim"}}
	priorDismissed := []DismissedFinding{{
		Key:     "K5",
		Finding: Finding{File: "b.go", Category: CategoryRisk, Title: "Gone", Claim: "claim"},
	}}
	ledger := []DismissedFinding{
		{
			Key:     "K7",
			Finding: Finding{File: "c.go", Category: CategoryRisk, Title: "Active", Claim: "claim"},
		},
		{
			Key:             "K9",
			Finding:         Finding{File: "d.go", Category: CategoryRisk, Title: "Expired", Claim: "claim"},
			InvalidatedHead: "head2",
		},
	}
	findings := []Finding{
		{File: "a.go", Category: CategoryRisk, Title: "old", Claim: "claim"},
		{File: "b.go", Category: CategoryRisk, Title: "gone", Claim: "claim"},
		{File: "c.go", Category: CategoryRisk, Title: "active", Claim: "claim"},
		{File: "e.go", Category: CategoryRisk, Title: "New", Claim: "claim"},
	}
	out := AssignFindingKeys(findings, prior, priorDismissed, ledger)
	want := []string{"K2", "K5", "K7", "K10"}
	for i, key := range want {
		if out[i].Key != key {
			t.Fatalf("finding %d key = %q, want %q", i, out[i].Key, key)
		}
	}
}

func TestBuildDismissedFindingsBoundsAndOmits(t *testing.T) {
	entries := []DismissedFinding{
		{Key: "K1", Finding: Finding{Severity: SeverityBlocking, Category: CategoryRisk, File: "src/a.ts", Line: 4, Title: "One", Claim: "claim one"}},
		{Key: "K2", Finding: Finding{Severity: SeverityWarning, Category: CategoryDesign, File: "src/b.ts", Line: 8, Title: "Two", Claim: strings.Repeat("long ", 100)}},
	}
	text := BuildDismissedFindings(entries, 200)
	if !strings.Contains(text.Text, "Key: K1") || !strings.Contains(text.Text, "Title: One") {
		t.Fatalf("text = %q, want first entry", text.Text)
	}
	if !text.Truncated || len(text.Omitted) != 1 || text.Omitted[0] != "K2" {
		t.Fatalf("bounded = %+v, want K2 omitted and truncated", text)
	}
	if len(text.Text) > 200 || text.Bytes != len(text.Text) {
		t.Fatalf("text bytes = %d, reported %d, budget 200", len(text.Text), text.Bytes)
	}
}
