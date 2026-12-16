package review

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const (
	// maxGuidelineFileBytes caps how much of one document is read before the
	// shared budget applies. A pathological file must not exhaust memory.
	maxGuidelineFileBytes = 64 << 10
)

// guidelinePaths is the fixed reading order. It matches the repository docs the
// design names, root files first so the closest convention wins the budget.
var guidelinePaths = []string{
	"AGENTS.md",
	"CLAUDE.md",
	"CONTRIBUTING.md",
	".github/CONTRIBUTING.md",
}

// GuidelineDoc is one repository convention document, keyed by its
// repo-relative path.
type GuidelineDoc struct {
	Path string
	Body string
}

// GuidelineDocs reads the repository's own convention documents from dir:
// fixed root files first, then every .skills/<name>/SKILL.md sorted by path.
// Missing documents are not an error: many repositories have none and the
// review still runs. Each document is capped per file.
func GuidelineDocs(ctx context.Context, dir string) ([]GuidelineDoc, error) {
	if dir == "" {
		return nil, nil
	}
	docs := make([]GuidelineDoc, 0, len(guidelinePaths))
	for _, name := range guidelinePaths {
		if ctx.Err() != nil {
			return docs, nil
		}
		body := readGuideline(filepath.Join(dir, name))
		if body == "" {
			continue
		}
		docs = append(docs, GuidelineDoc{Path: filepath.ToSlash(name), Body: body})
	}

	skillRoot := filepath.Join(dir, ".skills")
	entries, err := os.ReadDir(skillRoot)
	if err != nil && !os.IsNotExist(err) {
		return docs, err
	}
	paths := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		paths = append(paths, ".skills/"+entry.Name()+"/SKILL.md")
	}
	sort.Strings(paths)
	for _, rel := range paths {
		if ctx.Err() != nil {
			return docs, nil
		}
		body := readGuideline(filepath.Join(dir, filepath.FromSlash(rel)))
		if body == "" {
			continue
		}
		docs = append(docs, GuidelineDoc{Path: rel, Body: body})
	}
	return docs, nil
}

// GuidelineIndex lists every available guideline path with its first heading so
// the brief names all documents without embedding their bodies.
func GuidelineIndex(docs []GuidelineDoc) string {
	if len(docs) == 0 {
		return ""
	}
	var out strings.Builder
	out.WriteString("Guideline documents:")
	for _, doc := range docs {
		out.WriteString("\n- ")
		out.WriteString(doc.Path)
		if heading := firstHeading(doc.Body); heading != "" {
			out.WriteString(": ")
			out.WriteString(heading)
		}
	}
	return out.String()
}

// RenderGuidelines renders the index and every guideline body for a brief.
// Callers apply the effort budget with BoundedGuidelines.
func RenderGuidelines(docs []GuidelineDoc) string {
	if len(docs) == 0 {
		return ""
	}
	sections := make([]string, 0, len(docs))
	for _, doc := range docs {
		sections = append(sections, "## "+doc.Path+"\n\n"+doc.Body)
	}
	index := GuidelineIndex(docs)
	if index == "" {
		return strings.Join(sections, "\n\n")
	}
	return index + "\n\n" + strings.Join(sections, "\n\n")
}

func firstHeading(body string) string {
	for _, line := range strings.Split(body, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "# ") {
			return strings.TrimSpace(strings.TrimPrefix(trimmed, "# "))
		}
	}
	return ""
}

// readGuideline returns one trimmed document, or an empty string when it is
// absent or unreadable.
func readGuideline(name string) string {
	file, err := os.Open(name)
	if err != nil {
		return ""
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxGuidelineFileBytes))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}
