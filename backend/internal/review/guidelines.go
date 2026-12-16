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
		body := readGuideline(dir, name)
		if body == "" {
			continue
		}
		docs = append(docs, GuidelineDoc{Path: filepath.ToSlash(name), Body: body})
	}

	skillRoot := filepath.Join(dir, ".skills")
	info, statErr := os.Lstat(skillRoot)
	if statErr != nil && !os.IsNotExist(statErr) {
		return docs, statErr
	}
	if statErr != nil || !info.IsDir() {
		return docs, nil
	}
	entries, err := os.ReadDir(skillRoot)
	if err != nil {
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
		body := readGuideline(dir, rel)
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
// absent, unreadable, a symlink, or not a regular file. Every component below
// dir is checked with Lstat so a committed symlink cannot leak host files into
// the untrusted brief.
func readGuideline(root, rel string) string {
	parts := strings.Split(filepath.ToSlash(rel), "/")
	current := root
	for index, part := range parts {
		if part == "" || part == "." || part == ".." {
			return ""
		}
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if err != nil {
			return ""
		}
		if index < len(parts)-1 {
			if !info.IsDir() {
				return ""
			}
			continue
		}
		if !info.Mode().IsRegular() {
			return ""
		}
	}
	file, err := os.Open(current)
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
