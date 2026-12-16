package review

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Raist90/triage/backend/internal/diff"
)

func writeGuidelineFile(t *testing.T, name, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestGuidelinesCap(t *testing.T) {
	dir := t.TempDir()
	var body strings.Builder
	for index := 0; index < 2000; index++ {
		fmt.Fprintf(&body, "guideline line %d with enough characters to be worth reading\n", index)
	}
	writeGuidelineFile(t, filepath.Join(dir, "AGENTS.md"), body.String())

	got := Guidelines(context.Background(), dir)
	if len(got) > DefaultBudgets().Guidelines {
		t.Fatalf("Guidelines = %d bytes, budget %d", len(got), DefaultBudgets().Guidelines)
	}
	if !strings.Contains(got, "… [truncated]") {
		t.Fatalf("Guidelines did not mark truncation: %q", got)
	}
	if !strings.HasPrefix(got, "## AGENTS.md") {
		t.Fatalf("Guidelines lost its section heading: %q", got[:min(40, len(got))])
	}
}

func TestGuidelinesMissingDocs(t *testing.T) {
	if got := Guidelines(context.Background(), t.TempDir()); got != "" {
		t.Fatalf("Guidelines = %q, want empty", got)
	}
}

func TestBoundedGuidelinesRespectsBudget(t *testing.T) {
	value := strings.Repeat("rule line\n", 2000)
	bounded := BoundedGuidelines(value, DefaultBudgets())
	if !bounded.Truncated {
		t.Fatal("BoundedGuidelines did not report truncation")
	}
	if len(bounded.Text) > DefaultBudgets().Guidelines || bounded.Bytes != len(bounded.Text) {
		t.Fatalf("text = %d bytes, reported %d, budget %d", len(bounded.Text), bounded.Bytes, DefaultBudgets().Guidelines)
	}
}

func TestBuildBoundedDiffTruncatesSemantic(t *testing.T) {
	var semantic strings.Builder
	covered := make(map[string]bool)
	for index := 0; index < 2000; index++ {
		name := fmt.Sprintf("src/file%04d.go", index)
		covered[name] = true
		fmt.Fprintf(&semantic, "### %s\n\n- modified line with padding padding padding\n\n", name)
	}
	if semantic.Len() <= DefaultBudgets().Semantic {
		t.Fatalf("semantic fixture is only %d bytes", semantic.Len())
	}
	files := []diff.File{{Path: "src/one.go", Status: "modified", Patch: "+one\n"}}

	_, semanticText, _, notes := BuildBoundedDiff(semantic.String(), covered, files, []byte("diff --git a/src/one.go b/src/one.go\n+one\n"), DefaultBudgets())
	if !semanticText.Truncated {
		t.Fatal("semantic report was not truncated")
	}
	if len(semanticText.Text) > DefaultBudgets().Semantic {
		t.Fatalf("semantic text = %d bytes, budget %d", len(semanticText.Text), DefaultBudgets().Semantic)
	}
	if !strings.Contains(semanticText.Text, "… [truncated]") {
		t.Fatal("semantic truncation was not marked")
	}
	if len(semanticText.Omitted) == 0 {
		t.Fatal("semantic truncation did not record omitted files")
	}
	if !strings.Contains(strings.Join(notes, "\n"), "semantic report omitted files: ") {
		t.Fatalf("notes = %v, want omitted semantic files", notes)
	}
}

func TestBuildBoundedDiffOrdersLowValueLast(t *testing.T) {
	files := []diff.File{
		{Path: "dist/app.js", Status: "modified", Kinds: []string{diff.KindGenerated}, Patch: "diff --git a/dist/app.js b/dist/app.js\n+generated\n"},
		{Path: "src/main.go", Status: "modified", Patch: "diff --git a/src/main.go b/src/main.go\n+source\n"},
	}

	_, _, uncovered, _ := BuildBoundedDiff("", nil, files, nil, DefaultBudgets())
	source := strings.Index(uncovered.Text, "diff --git a/src/main.go")
	generated := strings.Index(uncovered.Text, "diff --git a/dist/app.js")
	if source < 0 || generated < 0 {
		t.Fatalf("missing patches in uncovered diff: %q", uncovered.Text)
	}
	if source > generated {
		t.Fatalf("generated file was served before source: %q", uncovered.Text)
	}
}

func TestBuildBoundedDiffOmitsFilesOverBudget(t *testing.T) {
	patch := func(name string, lines int) string {
		var builder strings.Builder
		fmt.Fprintf(&builder, "diff --git a/%s b/%s\n", name, name)
		for index := 0; index < lines; index++ {
			fmt.Fprintf(&builder, "+line %d of %s with padding padding padding\n", index, name)
		}
		return builder.String()
	}
	files := []diff.File{
		{Path: "src/first.go", Status: "modified", Patch: patch("src/first.go", 500)},
		{Path: "src/second.go", Status: "modified", Patch: patch("src/second.go", 500)},
	}

	_, _, uncovered, notes := BuildBoundedDiff("", nil, files, nil, DefaultBudgets())
	if !uncovered.Truncated {
		t.Fatal("large raw diff was not truncated")
	}
	if len(uncovered.Text) > DefaultBudgets().Uncovered {
		t.Fatalf("uncovered text = %d bytes, budget %d", len(uncovered.Text), DefaultBudgets().Uncovered)
	}
	if !strings.Contains(uncovered.Text, "… [truncated]") {
		t.Fatal("raw diff truncation was not marked")
	}
	if len(uncovered.Omitted) == 0 || uncovered.Omitted[0] != "src/second.go" {
		t.Fatalf("omitted = %v, want src/second.go", uncovered.Omitted)
	}
	if !strings.Contains(strings.Join(notes, "\n"), "diff omitted files: ") {
		t.Fatalf("notes = %v, want omitted files note", notes)
	}
}

func TestBuildBoundedDiffTruncatesRawWithoutFiles(t *testing.T) {
	unified := []byte(strings.Repeat("+line of raw diff with padding padding padding\n", 2000))
	_, _, uncovered, notes := BuildBoundedDiff("", nil, nil, unified, DefaultBudgets())
	if !uncovered.Truncated {
		t.Fatal("large raw diff was not truncated")
	}
	if len(uncovered.Text) > DefaultBudgets().Uncovered {
		t.Fatalf("uncovered text = %d bytes, budget %d", len(uncovered.Text), DefaultBudgets().Uncovered)
	}
	if !strings.Contains(strings.Join(notes, "\n"), "raw diff truncated to fit the context budget") {
		t.Fatalf("notes = %v, want raw diff truncation note", notes)
	}
}

func TestGuidelinesOrderAndNames(t *testing.T) {
	dir := t.TempDir()
	writeGuidelineFile(t, filepath.Join(dir, "AGENTS.md"), "agents rules")
	writeGuidelineFile(t, filepath.Join(dir, "CLAUDE.md"), "claude rules")
	writeGuidelineFile(t, filepath.Join(dir, "CONTRIBUTING.md"), "contributing rules")
	writeGuidelineFile(t, filepath.Join(dir, ".github", "CONTRIBUTING.md"), "github contributing rules")

	got := Guidelines(context.Background(), dir)
	if got == "" {
		t.Fatal("Guidelines returned nothing")
	}
	names := []string{"## AGENTS.md", "## CLAUDE.md", "## CONTRIBUTING.md", "## .github/CONTRIBUTING.md"}
	last := -1
	for _, name := range names {
		index := strings.Index(got, name)
		if index < 0 {
			t.Fatalf("missing section %q in %q", name, got)
		}
		if index <= last {
			t.Fatalf("section %q is out of order in %q", name, got)
		}
		last = index
	}
}

func TestBuildBoundedDiffPartialPatchStaysInBudget(t *testing.T) {
	patch := "diff --git a/src/one.go b/src/one.go\n+" + strings.Repeat("padding ", 7000)
	files := []diff.File{{Path: "src/one.go", Status: "modified", Patch: patch}}
	if len(patch) <= minPartialBytes {
		t.Fatalf("patch fixture is only %d bytes", len(patch))
	}

	_, _, uncovered, _ := BuildBoundedDiff("", nil, files, nil, DefaultBudgets())
	if !uncovered.Truncated {
		t.Fatal("single long-line patch was not truncated")
	}
	if len(uncovered.Text) > DefaultBudgets().Uncovered || uncovered.Bytes != len(uncovered.Text) {
		t.Fatalf("uncovered text = %d bytes, reported %d, budget %d", len(uncovered.Text), uncovered.Bytes, DefaultBudgets().Uncovered)
	}
}

func TestParseEffortDefaultsAndRejectsUnknown(t *testing.T) {
	cases := []struct {
		raw    string
		want   Effort
		wantOK bool
	}{
		{"", EffortBalanced, true},
		{"balanced", EffortBalanced, true},
		{"low", EffortLow, true},
		{"HIGH", EffortHigh, true},
		{"medium", "", false},
	}
	for _, tc := range cases {
		got, ok := ParseEffort(tc.raw)
		if ok != tc.wantOK || got != tc.want {
			t.Fatalf("ParseEffort(%q) = (%q, %v), want (%q, %v)", tc.raw, got, ok, tc.want, tc.wantOK)
		}
	}
}

func TestBudgetsForEffort(t *testing.T) {
	cases := []struct {
		effort Effort
		want   Budgets
	}{
		{EffortLow, Budgets{Guidelines: 8 << 10, Semantic: 24 << 10, Uncovered: 16 << 10}},
		{EffortBalanced, Budgets{Guidelines: 16 << 10, Semantic: 48 << 10, Uncovered: 24 << 10}},
		{EffortHigh, Budgets{Guidelines: 12 << 10, Semantic: 96 << 10, Uncovered: 48 << 10}},
	}
	for _, tc := range cases {
		if got := BudgetsFor(tc.effort); got != tc.want {
			t.Fatalf("BudgetsFor(%q) = %+v, want %+v", tc.effort, got, tc.want)
		}
	}
	if got := DefaultBudgets(); got != BudgetsFor(EffortHigh) {
		t.Fatalf("DefaultBudgets() = %+v, want high %+v", got, BudgetsFor(EffortHigh))
	}
}

func TestInstructionsForEffort(t *testing.T) {
	if ReviewGuideVersion != "3" {
		t.Fatalf("ReviewGuideVersion = %q, want 3", ReviewGuideVersion)
	}
	low := InstructionsFor(EffortLow)
	balanced := InstructionsFor(EffortBalanced)
	high := InstructionsFor(EffortHigh)
	for name, guide := range map[string]string{"low": low, "balanced": balanced, "high": high} {
		if !strings.Contains(guide, "version 3") || !strings.Contains(guide, "read_brief") {
			t.Fatalf("%s guide missing version or read_brief: %q", name, guide)
		}
		if !strings.Contains(guide, "at most 3 findings") && !strings.Contains(guide, "at most 5\n   findings") {
			t.Fatalf("%s guide missing output cap", name)
		}
		if !strings.Contains(guide, "wait for them to return") {
			t.Fatalf("%s guide missing wait-for-subagents rule: %q", name, guide)
		}
		if !strings.Contains(guide, "in the uncovered section") {
			t.Fatalf("%s guide missing uncovered raw patch note: %q", name, guide)
		}
	}
	if strings.Contains(strings.ToLower(low), "five") || strings.Contains(strings.ToLower(low), "subagent") && !strings.Contains(low, "no subagents") {
		t.Fatalf("low guide still fans out: %q", low)
	}
	if strings.Contains(strings.ToLower(balanced), "five") || !strings.Contains(balanced, "at most two subagents") {
		t.Fatalf("balanced guide must not mandate five lenses: %q", balanced)
	}
	if !strings.Contains(high, "at most five") || !strings.Contains(high, "test coverage") {
		t.Fatalf("high guide should keep the five lenses: %q", high)
	}
}

func TestBuildBoundedDiffIncludesPatchesForOmittedSemanticFiles(t *testing.T) {
	files := []diff.File{
		{Path: "a.go", Status: "modified", Patch: "diff --git a/a.go b/a.go\n+kept semantic change\n"},
		{Path: "b.go", Status: "modified", Patch: "diff --git a/b.go b/b.go\n+raw patch for b\n"},
	}
	covered := map[string]bool{"a.go": true, "b.go": true}
	semantic := "### a.go\n- change a\n\n### b.go\n- change b\n\n"

	changed, sem, uncovered, notes := BuildBoundedDiff(semantic, covered, files, nil, Budgets{Semantic: 20, Uncovered: 1 << 10})
	if !sem.Truncated || len(sem.Omitted) != 1 || sem.Omitted[0] != "b.go" {
		t.Fatalf("semantic = %+v, want b.go omitted and truncated", sem)
	}
	if !changed[1].Covered {
		t.Fatalf("changed = %+v, want b.go still marked covered by sem", changed)
	}
	if !strings.Contains(uncovered.Text, "raw patch for b") {
		t.Fatalf("uncovered = %+v, want raw patch for omitted semantic file b.go", uncovered)
	}
	if strings.Contains(uncovered.Text, "kept semantic change") {
		t.Fatalf("uncovered = %+v, must not include a file kept in the semantic report", uncovered)
	}
	if !strings.Contains(strings.Join(notes, "; "), "semantic report omitted files: b.go") {
		t.Fatalf("notes = %v, want omitted semantic file named", notes)
	}
}

func TestBuildBoundedDiffLeavesCoveredPatchesOutWhenSemanticFits(t *testing.T) {
	files := []diff.File{
		{Path: "a.go", Status: "modified", Patch: "diff --git a/a.go b/a.go\n+kept semantic change\n"},
	}
	covered := map[string]bool{"a.go": true}
	semantic := "### a.go\n- change a\n"
	_, sem, uncovered, _ := BuildBoundedDiff(semantic, covered, files, nil, Budgets{Semantic: 1 << 10, Uncovered: 1 << 10})
	if sem.Truncated {
		t.Fatalf("semantic = %+v, want untruncated", sem)
	}
	if uncovered.Text != "" || len(uncovered.Omitted) != 0 {
		t.Fatalf("uncovered = %+v, want empty for a fully covered semantic report", uncovered)
	}
}

func TestBoundedGuidelinesUsesBudget(t *testing.T) {
	text := strings.Repeat("rule line\n", 2000)
	low := BoundedGuidelines(text, BudgetsFor(EffortLow))
	if !low.Truncated || len(low.Text) > BudgetsFor(EffortLow).Guidelines {
		t.Fatalf("low guidelines not bounded: bytes=%d truncated=%v", len(low.Text), low.Truncated)
	}
	high := BoundedGuidelines(text, BudgetsFor(EffortHigh))
	if !high.Truncated || len(high.Text) > BudgetsFor(EffortHigh).Guidelines {
		t.Fatalf("high guidelines not bounded: bytes=%d truncated=%v", len(high.Text), high.Truncated)
	}
}
