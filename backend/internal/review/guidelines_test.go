package review

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGuidelineDocsReadsRootAndSkills(t *testing.T) {
	dir := t.TempDir()
	write := func(rel, body string) {
		t.Helper()
		path := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("AGENTS.md", "# Agent guide\n\nUse Bun.\n")
	write(".skills/zeta/SKILL.md", "# Zeta\n\nZeta rules.\n")
	write(".skills/actions/SKILL.md", "# Actions\n\nActions rules.\n")
	write("CLAUDE.md", "   \n")

	docs, err := GuidelineDocs(context.Background(), dir)
	if err != nil {
		t.Fatalf("GuidelineDocs: %v", err)
	}
	got := make([]string, 0, len(docs))
	for _, doc := range docs {
		got = append(got, doc.Path)
	}
	want := []string{"AGENTS.md", ".skills/actions/SKILL.md", ".skills/zeta/SKILL.md"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("paths = %v, want %v", got, want)
	}
	index := GuidelineIndex(docs)
	for _, wantLine := range []string{"AGENTS.md: Agent guide", ".skills/actions/SKILL.md: Actions"} {
		if !strings.Contains(index, wantLine) {
			t.Fatalf("index %q missing %q", index, wantLine)
		}
	}
	rendered := RenderGuidelines(docs)
	if !strings.Contains(rendered, "## .skills/actions/SKILL.md") || !strings.Contains(rendered, "Actions rules.") {
		t.Fatalf("rendered guidelines missing skill doc: %q", rendered)
	}
}

func TestGuidelineDocsCapsPerFile(t *testing.T) {
	dir := t.TempDir()
	big := strings.Repeat("rule line\n", 10000)
	if err := os.WriteFile(filepath.Join(dir, "AGENTS.md"), []byte(big), 0o600); err != nil {
		t.Fatal(err)
	}
	docs, err := GuidelineDocs(context.Background(), dir)
	if err != nil {
		t.Fatalf("GuidelineDocs: %v", err)
	}
	if len(docs) != 1 {
		t.Fatalf("docs = %d, want 1", len(docs))
	}
	if len(docs[0].Body) > maxGuidelineFileBytes {
		t.Fatalf("body = %d bytes, cap %d", len(docs[0].Body), maxGuidelineFileBytes)
	}
	if !strings.HasPrefix(docs[0].Body, "rule line") {
		t.Fatalf("body was not read from the start")
	}
}
