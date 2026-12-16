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
	if len(got) > MaxGuidelinesBytes {
		t.Fatalf("Guidelines = %d bytes, budget %d", len(got), MaxGuidelinesBytes)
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
	bounded := BoundedGuidelines(value)
	if !bounded.Truncated {
		t.Fatal("BoundedGuidelines did not report truncation")
	}
	if len(bounded.Text) > MaxGuidelinesBytes || bounded.Bytes != len(bounded.Text) {
		t.Fatalf("text = %d bytes, reported %d, budget %d", len(bounded.Text), bounded.Bytes, MaxGuidelinesBytes)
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
	if semantic.Len() <= MaxSemanticBytes {
		t.Fatalf("semantic fixture is only %d bytes", semantic.Len())
	}
	files := []diff.File{{Path: "src/one.go", Status: "modified", Patch: "+one\n"}}

	_, semanticText, _, notes := BuildBoundedDiff(semantic.String(), covered, files, []byte("diff --git a/src/one.go b/src/one.go\n+one\n"))
	if !semanticText.Truncated {
		t.Fatal("semantic report was not truncated")
	}
	if len(semanticText.Text) > MaxSemanticBytes {
		t.Fatalf("semantic text = %d bytes, budget %d", len(semanticText.Text), MaxSemanticBytes)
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

	_, _, uncovered, _ := BuildBoundedDiff("", nil, files, nil)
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

	_, _, uncovered, notes := BuildBoundedDiff("", nil, files, nil)
	if !uncovered.Truncated {
		t.Fatal("large raw diff was not truncated")
	}
	if len(uncovered.Text) > MaxUncoveredBytes {
		t.Fatalf("uncovered text = %d bytes, budget %d", len(uncovered.Text), MaxUncoveredBytes)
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
	_, _, uncovered, notes := BuildBoundedDiff("", nil, nil, unified)
	if !uncovered.Truncated {
		t.Fatal("large raw diff was not truncated")
	}
	if len(uncovered.Text) > MaxUncoveredBytes {
		t.Fatalf("uncovered text = %d bytes, budget %d", len(uncovered.Text), MaxUncoveredBytes)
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

	_, _, uncovered, _ := BuildBoundedDiff("", nil, files, nil)
	if !uncovered.Truncated {
		t.Fatal("single long-line patch was not truncated")
	}
	if len(uncovered.Text) > MaxUncoveredBytes || uncovered.Bytes != len(uncovered.Text) {
		t.Fatalf("uncovered text = %d bytes, reported %d, budget %d", len(uncovered.Text), uncovered.Bytes, MaxUncoveredBytes)
	}
}
