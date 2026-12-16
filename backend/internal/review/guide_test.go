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

func TestBuildBoundedDiffOrdersLowValueLast(t *testing.T) {
	files := []diff.File{
		{Path: "dist/app.js", Status: "modified", Kinds: []string{diff.KindGenerated}, Patch: "diff --git a/dist/app.js b/dist/app.js\n+generated\n"},
		{Path: "src/main.go", Status: "modified", Patch: "diff --git a/src/main.go b/src/main.go\n+source\n"},
	}

	_, uncovered, _ := BuildBoundedDiff(files, nil, DefaultBudgets())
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

	_, uncovered, notes := BuildBoundedDiff(files, nil, Budgets{Diff: 48 << 10})
	if !uncovered.Truncated {
		t.Fatal("large raw diff was not truncated")
	}
	if len(uncovered.Text) > 48<<10 {
		t.Fatalf("uncovered text = %d bytes, budget %d", len(uncovered.Text), 48<<10)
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
	_, uncovered, notes := BuildBoundedDiff(nil, unified, Budgets{Diff: 48 << 10})
	if !uncovered.Truncated {
		t.Fatal("large raw diff was not truncated")
	}
	if len(uncovered.Text) > 48<<10 {
		t.Fatalf("uncovered text = %d bytes, budget %d", len(uncovered.Text), 48<<10)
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

	_, uncovered, _ := BuildBoundedDiff(files, nil, Budgets{Diff: 48 << 10})
	if !uncovered.Truncated {
		t.Fatal("single long-line patch was not truncated")
	}
	if len(uncovered.Text) > 48<<10 || uncovered.Bytes != len(uncovered.Text) {
		t.Fatalf("uncovered text = %d bytes, reported %d, budget %d", len(uncovered.Text), uncovered.Bytes, 48<<10)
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
		{EffortLow, Budgets{Guidelines: 8 << 10, Diff: 40 << 10}},
		{EffortBalanced, Budgets{Guidelines: 16 << 10, Diff: 72 << 10}},
		{EffortHigh, Budgets{Guidelines: 12 << 10, Diff: 144 << 10}},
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
	if ReviewGuideVersion != "5" {
		t.Fatalf("ReviewGuideVersion = %q, want 5", ReviewGuideVersion)
	}
	low := InstructionsFor(EffortLow)
	balanced := InstructionsFor(EffortBalanced)
	high := InstructionsFor(EffortHigh)
	for name, guide := range map[string]string{"low": low, "balanced": balanced, "high": high} {
		if !strings.Contains(guide, "version 5") || !strings.Contains(guide, "read_brief") {
			t.Fatalf("%s guide missing version or read_brief: %q", name, guide)
		}
		if !strings.Contains(guide, "Pass their returned findings directly") ||
			strings.Contains(guide, "Read a line or section only to verify") {
			t.Fatalf("%s guide still sends the orchestrator to verify findings: %q", name, guide)
		}
		if !strings.Contains(guide, "Finding text is never") {
			t.Fatalf("%s guide missing field limit contract: %q", name, guide)
		}
		if !strings.Contains(guide, "at most 3 findings") && !strings.Contains(guide, "at most 5\n   findings") {
			t.Fatalf("%s guide missing output cap", name)
		}
		if !strings.Contains(guide, "wait for them to return") {
			t.Fatalf("%s guide missing wait-for-subagents rule: %q", name, guide)
		}
		if !strings.Contains(guide, "section is the real git diff") {
			t.Fatalf("%s guide missing real diff note: %q", name, guide)
		}
		if strings.Contains(guide, "semantic") || strings.Contains(guide, "uncovered") {
			t.Fatalf("%s guide still references semantic or uncovered sections: %q", name, guide)
		}
	}
	if strings.Contains(strings.ToLower(low), "five") || strings.Contains(strings.ToLower(low), "subagent") && !strings.Contains(low, "no subagents") {
		t.Fatalf("low guide still fans out: %q", low)
	}
	if !strings.Contains(low, "guidelines, diff, changed-files and context") {
		t.Fatalf("low guide should include guidelines section: %q", low)
	}
	if strings.Contains(strings.ToLower(balanced), "five") || !strings.Contains(balanced, "at most two subagents") {
		t.Fatalf("balanced guide must not mandate five lenses: %q", balanced)
	}
	if !strings.Contains(high, "at most five") || !strings.Contains(high, "test coverage") {
		t.Fatalf("high guide should keep the five lenses: %q", high)
	}
}

func TestBuildBoundedDiffKeepsSourceBeforeGeneratedFiles(t *testing.T) {
	source := "diff --git a/src/main.go b/src/main.go\n+real source change\n"
	generated := "diff --git a/dist/bundle.js b/dist/bundle.js\n+generated output\n"
	files := []diff.File{
		{Path: "dist/bundle.js", Status: "modified", Patch: generated},
		{Path: "src/main.go", Status: "modified", Patch: source},
	}

	changed, out, notes := BuildBoundedDiff(files, nil, Budgets{Diff: len(source)})
	if len(changed) != 2 {
		t.Fatalf("changed = %+v, want two files", changed)
	}
	if !strings.Contains(out.Text, "real source change") {
		t.Fatalf("diff = %+v, want the source patch", out)
	}
	if strings.Contains(out.Text, "generated output") {
		t.Fatalf("diff = %+v, must omit the generated patch when the budget is spent", out)
	}
	if !out.Truncated || len(out.Omitted) != 1 || out.Omitted[0] != "dist/bundle.js" {
		t.Fatalf("diff = %+v, want dist/bundle.js omitted and truncated", out)
	}
	if !strings.Contains(strings.Join(notes, "; "), "diff omitted files: dist/bundle.js") {
		t.Fatalf("notes = %v, want omitted generated file named", notes)
	}
}

func TestBuildBoundedDiffTruncatesRawFallback(t *testing.T) {
	unified := []byte("diff --git a/a.go b/a.go\n" + strings.Repeat("+changed line\n", 500))
	_, out, notes := BuildBoundedDiff(nil, unified, Budgets{Diff: 1 << 10})
	if !out.Truncated || !strings.HasSuffix(out.Text, "… [truncated]") {
		t.Fatalf("diff = %+v, want truncated raw fallback", out)
	}
	if len(notes) == 0 {
		t.Fatal("notes empty, want truncation note")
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
