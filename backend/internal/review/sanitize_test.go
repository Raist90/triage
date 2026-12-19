package review

import (
	"fmt"
	"strings"
	"testing"

	"github.com/Raist90/triage/backend/internal/diff"
)

// A blank context line is one space in a unified diff. Building the patches by
// concatenation keeps that space out of this source file's line endings.
const checkoutPatch = "diff --git a/api/checkout.go b/api/checkout.go\n" +
	"index 1111111..2222222 100644\n" +
	"--- a/api/checkout.go\n" +
	"+++ b/api/checkout.go\n" +
	"@@ -1,3 +1,5 @@\n" +
	" package api\n" +
	" \n" +
	"+// Retry reuses the request key.\n" +
	"+// Keep the retry bounded.\n" +
	" func checkout() {}\n"

const deletedPatch = "diff --git a/api/checkout.go b/api/checkout.go\n" +
	"index 1111111..2222222 100644\n" +
	"--- a/api/checkout.go\n" +
	"+++ b/api/checkout.go\n" +
	"@@ -1,3 +1,2 @@\n" +
	" package api\n" +
	" \n" +
	"-func checkout() {}\n"

const (
	checkoutEvidence       = "// Retry reuses the request key."
	checkoutSecondEvidence = "// Keep the retry bounded."
)

var guidelinesFixture = []GuidelineDoc{{
	Path: "AGENTS.md",
	Body: "Use Bun.\nDo not add dependencies.",
}}

func fixtureFiles() []diff.File {
	return diff.Parse([]byte(checkoutPatch))
}

func fixtureGrounding() Grounding {
	return Grounding{Files: fixtureFiles(), Guidelines: guidelinesFixture}
}

func finding(severity Severity, title, evidence string) Finding {
	return Finding{
		Severity: severity,
		Category: CategoryCorrectness,
		Title:    title,
		Claim:    "claim",
		File:     "api/checkout.go",
		Evidence: evidence,
	}
}

func TestSanitizeResolvesLineFromEvidence(t *testing.T) {
	item := finding(SeverityWarning, "retry comment", checkoutEvidence)
	item.Line = 999
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, fixtureGrounding())

	if len(out.Findings) != 1 {
		t.Fatalf("findings = %+v, dropped = %+v", out.Findings, out.Dropped)
	}
	if out.Findings[0].Line != 3 {
		t.Fatalf("line = %d, want the changed line", out.Findings[0].Line)
	}
	if !out.Findings[0].Anchored {
		t.Fatal("a resolved finding must be anchored")
	}
}

func TestSanitizeResolvesDeletedLine(t *testing.T) {
	item := finding(SeverityWarning, "deleted function", "func checkout() {}")
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, Grounding{Files: diff.Parse([]byte(deletedPatch))})

	if len(out.Findings) != 1 {
		t.Fatalf("findings = %+v, dropped = %+v", out.Findings, out.Dropped)
	}
	if out.Findings[0].Line != 3 {
		t.Fatalf("line = %d, want the old-side line", out.Findings[0].Line)
	}
}

func TestSanitizeNormalizesEvidenceWhitespace(t *testing.T) {
	item := finding(SeverityWarning, "spacing", "  //   Retry reuses the request key.  ")
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, fixtureGrounding())
	if len(out.Findings) != 1 {
		t.Fatalf("findings = %+v, dropped = %+v", out.Findings, out.Dropped)
	}
}

func TestSanitizeKeepsAllFindingsAndOrders(t *testing.T) {
	findings := make([]Finding, 0, 50)
	findings = append(findings, finding(SeverityBlocking, "last blocking", checkoutEvidence))
	for index := 0; index < 49; index++ {
		findings = append(findings, finding(SeverityWarning, fmt.Sprintf("warning %d", index), checkoutEvidence))
	}
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true, Summary: "ok"}, Findings: findings}, fixtureGrounding())

	if len(out.Findings) != 50 {
		t.Fatalf("findings = %d, want 50", len(out.Findings))
	}
	if out.Omitted != 0 || len(out.Dropped) != 0 {
		t.Fatalf("omitted = %d, dropped = %d, want none", out.Omitted, len(out.Dropped))
	}
	if out.Findings[0].Severity != SeverityBlocking {
		t.Fatalf("blocking should sort first: %+v", out.Findings[0])
	}
	if out.Findings[0].ID != "F1" || out.Findings[49].ID != "F50" {
		t.Fatalf("ids = %q..%q", out.Findings[0].ID, out.Findings[49].ID)
	}
}

func TestSanitizeKeepsAllPraise(t *testing.T) {
	findings := []Finding{
		finding(SeverityPraise, "one", checkoutEvidence),
		finding(SeverityPraise, "two", checkoutEvidence),
		finding(SeverityPraise, "three", checkoutEvidence),
	}
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true, Summary: "ok"}, Findings: findings}, fixtureGrounding())
	if len(out.Findings) != 3 || out.Omitted != 0 {
		t.Fatalf("findings = %d omitted = %d", len(out.Findings), out.Omitted)
	}
}

func TestSanitizeBlockingOverridesVerdict(t *testing.T) {
	out := Sanitize(Review{
		Verdict:  Verdict{SafeToMerge: true, Summary: "ok"},
		Findings: []Finding{finding(SeverityBlocking, "bug", checkoutEvidence)},
	}, fixtureGrounding())
	if out.Verdict.SafeToMerge {
		t.Fatal("blocking must force safeToMerge false")
	}
	if !out.Verdict.Overridden {
		t.Fatal("overridden must record the model's true verdict")
	}
}

func TestSanitizeEmptyUnsafeBecomesSafe(t *testing.T) {
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: false, Summary: "looks risky"}, Findings: []Finding{}}, fixtureGrounding())
	if !out.Verdict.SafeToMerge || !out.Verdict.Overridden {
		t.Fatalf("verdict = %+v", out.Verdict)
	}
}

func TestSanitizeDroppedUnverifiedKeepsUnsafeVerdict(t *testing.T) {
	item := finding(SeverityWarning, "not grounded", "func missing() {}")
	out := Sanitize(Review{
		Verdict:  Verdict{SafeToMerge: false, Summary: "Needs work."},
		Findings: []Finding{item},
	}, fixtureGrounding())
	if len(out.Findings) != 0 || out.Unverified != 1 {
		t.Fatalf("findings = %+v unverified = %d", out.Findings, out.Unverified)
	}
	if out.Verdict.SafeToMerge {
		t.Fatal("a dropped unverified finding must not turn the verdict safe")
	}
	if out.Verdict.Overridden {
		t.Fatal("an unsafe verdict kept after drops must not be marked overridden")
	}
}

func TestSanitizeDroppedBlockingKeepsVerdictUnsafe(t *testing.T) {
	invalid := finding(SeverityBlocking, "bad category", checkoutEvidence)
	invalid.Category = Category("style")
	conventions := finding(SeverityBlocking, "style blocker", checkoutEvidence)
	conventions.Category = CategoryConventions
	conventions.GuidelineQuote = "Use Bun."
	for _, tc := range []struct {
		name    string
		finding Finding
		reason  string
	}{
		{name: "invalid field", finding: invalid, reason: reasonInvalidField},
		{name: "severity rule", finding: conventions, reason: reasonSeverityRule},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{tc.finding}}, fixtureGrounding())
			if len(out.Findings) != 0 {
				t.Fatalf("findings = %+v", out.Findings)
			}
			if len(out.Dropped) != 1 || out.Dropped[0].Reason != tc.reason {
				t.Fatalf("dropped = %+v", out.Dropped)
			}
			if out.UnverifiedBlocking != 1 {
				t.Fatalf("unverified blocking = %d, want 1", out.UnverifiedBlocking)
			}
			if out.Verdict.SafeToMerge {
				t.Fatal("a dropped blocking finding must keep the verdict conservative")
			}
		})
	}
}

func TestSanitizeDropsUnknownEnum(t *testing.T) {
	findings := []Finding{
		finding(Severity("critical"), "bad severity", checkoutEvidence),
		finding(SeverityWarning, "bad category", checkoutEvidence),
	}
	findings[1].Category = Category("style")
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: findings}, fixtureGrounding())
	if len(out.Findings) != 0 {
		t.Fatalf("findings = %+v", out.Findings)
	}
	if len(out.Dropped) != 2 || out.Dropped[0].Reason != reasonInvalidField {
		t.Fatalf("dropped = %+v", out.Dropped)
	}
}

func TestSanitizeDeduplicatesNormalizedTitles(t *testing.T) {
	findings := []Finding{
		finding(SeverityWarning, "Same claim", checkoutEvidence),
		finding(SeverityWarning, "same   claim", checkoutEvidence),
	}
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: findings}, fixtureGrounding())
	if len(out.Findings) != 1 || out.Omitted != 1 {
		t.Fatalf("findings = %d omitted = %d", len(out.Findings), out.Omitted)
	}
	if len(out.Dropped) != 1 || out.Dropped[0].Reason != reasonDuplicate {
		t.Fatalf("dropped = %+v", out.Dropped)
	}
}

func TestSanitizeKeepsSameTitleOnDifferentEvidenceLines(t *testing.T) {
	findings := []Finding{
		finding(SeverityWarning, "Same title", checkoutEvidence),
		finding(SeverityWarning, "Same title", checkoutSecondEvidence),
	}
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: findings}, fixtureGrounding())
	if len(out.Findings) != 2 || out.Omitted != 0 {
		t.Fatalf("findings = %+v omitted = %d dropped = %+v", out.Findings, out.Omitted, out.Dropped)
	}
	if out.Findings[0].Line == out.Findings[1].Line {
		t.Fatalf("same-title findings collapsed onto one line: %+v", out.Findings)
	}
}

func TestSanitizeDuplicateBlockingKeepsVerdictUnsafe(t *testing.T) {
	findings := []Finding{
		finding(SeverityWarning, "Same claim", checkoutEvidence),
		finding(SeverityBlocking, "Same claim", checkoutEvidence),
	}
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: findings}, fixtureGrounding())
	if len(out.Findings) != 1 || out.Omitted != 1 {
		t.Fatalf("findings = %d omitted = %d", len(out.Findings), out.Omitted)
	}
	if out.UnverifiedBlocking != 1 {
		t.Fatalf("unverified blocking = %d, want 1", out.UnverifiedBlocking)
	}
	if out.Verdict.SafeToMerge {
		t.Fatal("a dropped duplicate blocking finding must keep the verdict conservative")
	}
}

func TestValidateRejectsOverLimitFieldsWithoutTruncating(t *testing.T) {
	long := strings.Repeat("x", 2000)
	item := finding(SeverityWarning, long, long)
	item.Claim = long
	item.Suggestion = long
	item.Guideline = long
	item.GuidelineQuote = long
	review := Review{Verdict: Verdict{SafeToMerge: true, Summary: long}, Findings: []Finding{item}}
	err := Validate(review)
	if err == nil {
		t.Fatal("Validate accepted over-limit fields")
	}
	for _, field := range []string{
		"verdict.summary", "findings[0].title", "findings[0].claim", "findings[0].suggestion",
		"findings[0].evidence", "findings[0].guideline", "findings[0].guidelineQuote",
	} {
		if !strings.Contains(err.Error(), field) {
			t.Fatalf("Validate error %q missing %s", err, field)
		}
	}
	if Validate(Review{Verdict: Verdict{SafeToMerge: true, Summary: "ok"}, Findings: []Finding{finding("Short", checkoutEvidence, "")}}) != nil {
		t.Fatal("Validate rejected a valid review")
	}
}

func TestValidateRejectsMissingRequiredFindingFields(t *testing.T) {
	valid := finding(SeverityWarning, "Title", checkoutEvidence)
	valid.Claim = "Claim"
	missingTitle := valid
	missingTitle.Title = "   "
	missingClaim := valid
	missingClaim.Claim = ""
	err := Validate(Review{
		Verdict:  Verdict{SafeToMerge: true, Summary: "ok"},
		Findings: []Finding{missingTitle, missingClaim},
	})
	if err == nil {
		t.Fatal("Validate accepted findings without required title or claim")
	}
	for _, field := range []string{"findings[0].title is required", "findings[1].claim is required"} {
		if !strings.Contains(err.Error(), field) {
			t.Fatalf("Validate error %q missing %q", err, field)
		}
	}
}

func TestSanitizePreservesFindingText(t *testing.T) {
	long := strings.Repeat("x", 500)
	item := finding(SeverityWarning, long, checkoutEvidence)
	item.Claim = long
	item.Suggestion = long
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true, Summary: long}, Findings: []Finding{item}}, fixtureGrounding())
	if len(out.Findings) != 1 || len(out.Dropped) != 0 {
		t.Fatalf("findings = %+v, dropped = %+v", out.Findings, out.Dropped)
	}
	got := out.Findings[0]
	if got.Title != long || got.Claim != long || got.Suggestion != long || out.Verdict.Summary != long {
		t.Fatalf("Sanitize truncated finding text: %q / %q / %q / %q", got.Title, got.Claim, got.Suggestion, out.Verdict.Summary)
	}
}

func TestSanitizeHidesUngroundedFindings(t *testing.T) {
	findings := []Finding{
		finding(SeverityWarning, "inside hunk", checkoutEvidence),
		finding(SeverityWarning, "context line in hunk", "package api"),
		finding(SeverityWarning, "no evidence", ""),
		finding(SeverityBlocking, "not in diff", "func missing() {}"),
		finding(SeverityWarning, "missing file", checkoutEvidence),
	}
	findings[4].File = "api/gone.go"
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: findings}, fixtureGrounding())

	if len(out.Findings) != 1 {
		t.Fatalf("findings = %d, want the one grounded finding", len(out.Findings))
	}
	if out.Unverified != 4 {
		t.Fatalf("unverified = %d, want 4", out.Unverified)
	}
	if out.UnverifiedBlocking != 1 {
		t.Fatalf("unverified blocking = %d, want 1", out.UnverifiedBlocking)
	}
	if out.Verdict.SafeToMerge {
		t.Error("a hidden blocking finding must keep the verdict conservative")
	}
	reasons := make(map[string]bool, len(out.Dropped))
	for _, dropped := range out.Dropped {
		reasons[dropped.Reason] = true
		if dropped.Reason == reasonEvidenceNotChanged && dropped.Evidence == "" {
			t.Fatalf("dropped finding lost its evidence: %+v", dropped)
		}
	}
	for _, want := range []string{reasonNoEvidence, reasonEvidenceNotChanged, reasonFileNotChanged} {
		if !reasons[want] {
			t.Fatalf("missing dropped reason %q in %+v", want, out.Dropped)
		}
	}
}

func TestSanitizeRequiresGuidelineQuote(t *testing.T) {
	item := finding(SeverityWarning, "dependencies", checkoutEvidence)
	item.Category = CategoryConventions
	item.Guideline = "AGENTS.md"
	item.GuidelineQuote = "Do not add dependencies."
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, fixtureGrounding())
	if len(out.Findings) != 1 {
		t.Fatalf("findings = %+v, dropped = %+v", out.Findings, out.Dropped)
	}
}

func TestSanitizeResolvesGuidelineByQuote(t *testing.T) {
	item := finding(SeverityWarning, "dependencies", checkoutEvidence)
	item.Category = CategoryConventions
	item.Guideline = "AGENTS.md (Frontend conventions)"
	item.GuidelineQuote = "Do not add dependencies."
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, fixtureGrounding())
	if len(out.Findings) != 1 {
		t.Fatalf("findings = %+v, dropped = %+v", out.Findings, out.Dropped)
	}
	if out.Findings[0].Guideline != "AGENTS.md" {
		t.Fatalf("guideline = %q, want the section that holds the quote", out.Findings[0].Guideline)
	}
}

func TestSanitizeHidesInventedGuideline(t *testing.T) {
	item := finding(SeverityWarning, "invented rule", checkoutEvidence)
	item.Category = CategoryConventions
	item.Guideline = "AGENTS.md"
	item.GuidelineQuote = "Never use maps."
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, fixtureGrounding())
	if len(out.Findings) != 0 {
		t.Fatalf("findings = %+v", out.Findings)
	}
	if len(out.Dropped) != 1 || out.Dropped[0].Reason != reasonGuidelineMismatch {
		t.Fatalf("dropped = %+v", out.Dropped)
	}
}

func TestSanitizeResolvesGuidelineFromSkillsDoc(t *testing.T) {
	docs := append(append([]GuidelineDoc{}, guidelinesFixture...), GuidelineDoc{
		Path: ".skills/actions/SKILL.md",
		Body: "# Review rules\n\nNever call a write tool from a subagent.\n",
	})
	item := finding(SeverityWarning, "write tool", checkoutEvidence)
	item.Category = CategoryConventions
	item.GuidelineQuote = "Never call a write tool from a subagent."
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, Grounding{Files: fixtureFiles(), Guidelines: docs})
	if len(out.Findings) != 1 {
		t.Fatalf("findings = %+v, dropped = %+v", out.Findings, out.Dropped)
	}
	if out.Findings[0].Guideline != ".skills/actions/SKILL.md" {
		t.Fatalf("guideline = %q, want the skills doc path", out.Findings[0].Guideline)
	}
}

func TestSanitizeConventionsCannotBlock(t *testing.T) {
	item := finding(SeverityBlocking, "style blocker", checkoutEvidence)
	item.Category = CategoryConventions
	item.Guideline = "AGENTS.md"
	item.GuidelineQuote = "Use Bun."
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, fixtureGrounding())
	if len(out.Findings) != 0 {
		t.Fatalf("findings = %+v", out.Findings)
	}
	if len(out.Dropped) != 1 || out.Dropped[0].Reason != reasonSeverityRule {
		t.Fatalf("dropped = %+v", out.Dropped)
	}
}

func TestSanitizeOrderIsStable(t *testing.T) {
	findings := []Finding{
		finding(SeverityWarning, "zeta", checkoutEvidence),
		finding(SeverityWarning, "alpha", checkoutEvidence),
		finding(SeverityWarning, "later", checkoutSecondEvidence),
	}
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: findings}, fixtureGrounding())
	if len(out.Findings) != 3 {
		t.Fatalf("findings = %+v", out.Findings)
	}
	got := []string{out.Findings[0].Title, out.Findings[1].Title, out.Findings[2].Title}
	want := []string{"alpha", "zeta", "later"}
	for index := range want {
		if got[index] != want[index] {
			t.Fatalf("order = %v, want %v", got, want)
		}
	}
}

func TestSanitizeFallsBackToSummary(t *testing.T) {
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true, Summary: ""}, Findings: []Finding{}}, fixtureGrounding())
	if out.Verdict.Summary == "" {
		t.Fatal("an empty summary must get a fallback")
	}
}

func TestSanitizeNormalizesLegacyRiskCategory(t *testing.T) {
	item := finding(SeverityWarning, "legacy risk", checkoutEvidence)
	item.Category = CategoryRisk
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, fixtureGrounding())
	if len(out.Findings) != 1 {
		t.Fatalf("findings = %+v dropped = %+v", out.Findings, out.Dropped)
	}
	if out.Findings[0].Category != CategoryCorrectness {
		t.Fatalf("category = %q, want correctness", out.Findings[0].Category)
	}
}

func TestSanitizeAcceptsSecurityAndCorrectness(t *testing.T) {
	for _, category := range []Category{CategorySecurity, CategoryCorrectness} {
		item := finding(SeverityNitpick, string(category), checkoutEvidence)
		item.Category = category
		out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{item}}, fixtureGrounding())
		if len(out.Findings) != 1 || out.Findings[0].Category != category {
			t.Fatalf("category %q: findings = %+v dropped = %+v", category, out.Findings, out.Dropped)
		}
		if out.Findings[0].Severity != SeverityNitpick || !out.Verdict.SafeToMerge {
			t.Fatalf("category %q changed severity or verdict: %+v", category, out)
		}
	}
}

func TestSanitizeDeduplicatesLegacyRiskAgainstCorrectness(t *testing.T) {
	legacy := finding(SeverityWarning, "same concern", checkoutEvidence)
	legacy.Category = CategoryRisk
	current := finding(SeverityWarning, "same concern", checkoutEvidence)
	current.Category = CategoryCorrectness
	out := Sanitize(Review{Verdict: Verdict{SafeToMerge: true}, Findings: []Finding{legacy, current}}, fixtureGrounding())
	if len(out.Findings) != 1 || out.Omitted != 1 {
		t.Fatalf("findings = %d omitted = %d, want one kept", len(out.Findings), out.Omitted)
	}
	if len(out.Dropped) != 1 || out.Dropped[0].Reason != reasonDuplicate {
		t.Fatalf("dropped = %+v", out.Dropped)
	}
}
