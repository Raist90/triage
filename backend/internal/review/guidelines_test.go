package review

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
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
	write(".agents/skills/zeta/SKILL.md", "# Zeta\n\nZeta rules.\n")
	write(".agents/skills/actions/SKILL.md", "# Actions\n\nActions rules.\n")
	write("CLAUDE.md", "   \n")
	write("docs/GLOSSARY.md", "# Glossary\n\nUse canonical terms.\n")

	docs, err := GuidelineDocs(context.Background(), dir)
	if err != nil {
		t.Fatalf("GuidelineDocs: %v", err)
	}
	got := make([]string, 0, len(docs))
	for _, doc := range docs {
		got = append(got, doc.Path)
	}
	want := []string{"AGENTS.md", "docs/GLOSSARY.md", ".agents/skills/actions/SKILL.md", ".agents/skills/zeta/SKILL.md"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("paths = %v, want %v", got, want)
	}
	index := GuidelineIndex(docs)
	for _, wantLine := range []string{"AGENTS.md: Agent guide", "docs/GLOSSARY.md: Glossary", ".agents/skills/actions/SKILL.md: Actions"} {
		if !strings.Contains(index, wantLine) {
			t.Fatalf("index %q missing %q", index, wantLine)
		}
	}
	rendered := RenderGuidelines(docs)
	if !strings.Contains(rendered, "## .agents/skills/actions/SKILL.md") || !strings.Contains(rendered, "Actions rules.") {
		t.Fatalf("rendered guidelines missing skill doc: %q", rendered)
	}
}

func TestGuidelineDocsLegacySkillsRootAndPrecedence(t *testing.T) {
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
	write(".agents/skills/shared/SKILL.md", "# Shared\n\nNew root.\n")
	write(".skills/shared/SKILL.md", "# Shared\n\nLegacy root.\n")
	write(".agents/skills/blank/SKILL.md", "  \n")
	write(".skills/blank/SKILL.md", "# Blank\n\nLegacy blank.\n")
	write(".skills/legacy/SKILL.md", "# Legacy\n\nLegacy only.\n")

	docs, err := GuidelineDocs(context.Background(), dir)
	if err != nil {
		t.Fatalf("GuidelineDocs: %v", err)
	}
	want := []string{".agents/skills/shared/SKILL.md", ".skills/legacy/SKILL.md"}
	got := make([]string, 0, len(docs))
	for _, doc := range docs {
		got = append(got, doc.Path)
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("paths = %v, want %v", got, want)
	}
	if !strings.Contains(docs[0].Body, "New root.") {
		t.Fatalf("shared skill body = %q, want .agents/skills copy", docs[0].Body)
	}
}

func TestGuidelineDocsSkipsSymlinks(t *testing.T) {
	dir := t.TempDir()
	outside := t.TempDir()
	secret := filepath.Join(outside, "secret.md")
	if err := os.WriteFile(secret, []byte("# Secret\n\nhost data\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, filepath.Join(dir, "AGENTS.md")); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, ".skills", "real"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".skills", "real", "SKILL.md"), []byte("# Real\n\nok\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, ".skills", "linked")); err != nil {
		t.Fatal(err)
	}

	docs, err := GuidelineDocs(context.Background(), dir)
	if err != nil {
		t.Fatalf("GuidelineDocs: %v", err)
	}
	if len(docs) != 1 || docs[0].Path != ".skills/real/SKILL.md" {
		t.Fatalf("docs = %+v, want only the regular skill file", docs)
	}
	if strings.Contains(docs[0].Body, "host data") {
		t.Fatalf("symlink content leaked: %q", docs[0].Body)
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

func TestGuidelineDocsCapsSkillCountAndTotalBytes(t *testing.T) {
	t.Run("skill count", func(t *testing.T) {
		dir := t.TempDir()
		for index := 0; index < maxGuidelineSkillDocs+10; index++ {
			name := filepath.Join(dir, ".skills", "skill-"+string(rune('a'+index%26))+strings.Repeat("x", index/26), "SKILL.md")
			if err := os.MkdirAll(filepath.Dir(name), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(name, []byte("# Skill\n\nrule\n"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		docs, err := GuidelineDocs(context.Background(), dir)
		if err != nil {
			t.Fatalf("GuidelineDocs: %v", err)
		}
		if len(docs) != maxGuidelineSkillDocs {
			t.Fatalf("docs = %d, want capped at %d", len(docs), maxGuidelineSkillDocs)
		}
	})

	t.Run("total bytes", func(t *testing.T) {
		dir := t.TempDir()
		body := strings.Repeat("rule line\n", 6000)
		for index := 0; index < 8; index++ {
			name := filepath.Join(dir, ".skills", "skill-"+string(rune('a'+index)), "SKILL.md")
			if err := os.MkdirAll(filepath.Dir(name), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(name, []byte(body), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		docs, err := GuidelineDocs(context.Background(), dir)
		if err != nil {
			t.Fatalf("GuidelineDocs: %v", err)
		}
		if len(docs) == 0 || len(docs) >= 8 {
			t.Fatalf("docs = %d, want fewer than all 8 skill documents", len(docs))
		}
		total := 0
		for _, doc := range docs {
			total += len(doc.Body)
		}
		if total > maxGuidelineTotalBytes {
			t.Fatalf("total body bytes = %d, cap %d", total, maxGuidelineTotalBytes)
		}
	})
}

func TestGuidelineDocsErrorsOnUnreadableFiles(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root ignores file permissions")
	}
	for _, rel := range []string{"AGENTS.md", ".skills/actions/SKILL.md"} {
		t.Run(rel, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, filepath.FromSlash(rel))
			if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, []byte("# Guide\n\nrule\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.Chmod(path, 0o000); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = os.Chmod(path, 0o600) })
			if _, err := GuidelineDocs(context.Background(), dir); err == nil {
				t.Fatalf("GuidelineDocs accepted unreadable %s", rel)
			}
		})
	}
}

func TestGuidelineDocsCountsWhitespaceAgainstTotalBytesCap(t *testing.T) {
	dir := t.TempDir()
	whitespace := strings.Repeat(" ", maxGuidelineFileBytes)
	for index := 0; index < 4; index++ {
		name := filepath.Join(dir, ".skills", "a-"+string(rune('a'+index)), "SKILL.md")
		if err := os.MkdirAll(filepath.Dir(name), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(name, []byte(whitespace), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	real := filepath.Join(dir, ".skills", "z-real", "SKILL.md")
	if err := os.MkdirAll(filepath.Dir(real), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(real, []byte("# Real\n\nrule\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	docs, err := GuidelineDocs(context.Background(), dir)
	if err != nil {
		t.Fatalf("GuidelineDocs: %v", err)
	}
	if len(docs) != 0 {
		t.Fatalf("docs = %+v, want whitespace-only skills to exhaust the total-byte cap", docs)
	}
}

func TestGuidelineDocsSkipsMissingSkillFilesForCountCap(t *testing.T) {
	dir := t.TempDir()
	for index := 0; index < maxGuidelineSkillDocs; index++ {
		skillDir := filepath.Join(dir, ".skills", "a-"+string(rune('0'+index/10))+string(rune('0'+index%10)))
		if err := os.MkdirAll(skillDir, 0o700); err != nil {
			t.Fatal(err)
		}
		if index%2 == 0 {
			if err := os.WriteFile(filepath.Join(skillDir, "SKILL.md"), nil, 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	real := filepath.Join(dir, ".skills", "z-real", "SKILL.md")
	if err := os.MkdirAll(filepath.Dir(real), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(real, []byte("# Real\n\nrule\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	docs, err := GuidelineDocs(context.Background(), dir)
	if err != nil {
		t.Fatalf("GuidelineDocs: %v", err)
	}
	if len(docs) != 1 || docs[0].Path != ".skills/z-real/SKILL.md" {
		t.Fatalf("docs = %+v, want the real skill after missing and empty directories", docs)
	}
}

type cancelAfterContext struct {
	remaining int
	err       error
}

func (c *cancelAfterContext) Deadline() (time.Time, bool) { return time.Time{}, false }
func (c *cancelAfterContext) Done() <-chan struct{}       { return nil }
func (c *cancelAfterContext) Value(any) any               { return nil }
func (c *cancelAfterContext) Err() error {
	if c.remaining > 0 {
		c.remaining--
		return nil
	}
	return c.err
}

func TestGuidelineDocsReturnsErrorOnCanceledContext(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "AGENTS.md"), []byte("# Agent guide\n\nUse Bun.\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	real := filepath.Join(dir, ".skills", "actions", "SKILL.md")
	if err := os.MkdirAll(filepath.Dir(real), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(real, []byte("# Actions\n\nrule\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Run("before read", func(t *testing.T) {
		ctx := &cancelAfterContext{err: context.Canceled}
		docs, err := GuidelineDocs(ctx, dir)
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want context.Canceled", err)
		}
		if len(docs) != 0 {
			t.Fatalf("docs = %+v, want none", docs)
		}
	})

	t.Run("before skills", func(t *testing.T) {
		ctx := &cancelAfterContext{remaining: len(guidelinePaths), err: context.Canceled}
		docs, err := GuidelineDocs(ctx, dir)
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want context.Canceled", err)
		}
		if len(docs) != 1 || docs[0].Path != "AGENTS.md" {
			t.Fatalf("docs = %+v, want partial root doc with error", docs)
		}
	})
}
