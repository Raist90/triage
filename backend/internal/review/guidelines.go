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
	// maxGuidelineSkillDocs and maxGuidelineTotalBytes bound how many skill
	// documents and how much text GuidelineDocs reads from the skill roots, so
	// a PR cannot force large allocations before the brief budget truncates them.
	maxGuidelineSkillDocs  = 64
	maxGuidelineTotalBytes = 256 << 10
)

// skillRoots are scanned in order. A skill name found in an earlier root is not
// read again from a later one, so .agents/skills wins over the legacy .skills.
var skillRoots = []string{".agents/skills", ".skills"}

// guidelinePaths is the fixed reading order. It matches the repository docs the
// design names, root files first so the closest convention wins the budget.
var guidelinePaths = []string{
	"AGENTS.md",
	"CLAUDE.md",
	"CONTRIBUTING.md",
	".github/CONTRIBUTING.md",
	"docs/GLOSSARY.md",
}

// GuidelineDoc is one repository convention document, keyed by its
// repo-relative path.
type GuidelineDoc struct {
	Path string
	Body string
}

// GuidelineDocs reads the repository's own convention documents from dir:
// fixed root files first, then every .agents/skills/<name>/SKILL.md sorted by
// path, then the legacy .skills/<name>/SKILL.md root for names not already
// seen. Missing documents and symlinks are not an error: many repositories have
// none and the review still runs. Each document is capped per file, and the
// skill scan is capped by document count and total bytes. Existing documents
// that cannot be read are returned as an error.
func GuidelineDocs(ctx context.Context, dir string) ([]GuidelineDoc, error) {
	if dir == "" {
		return nil, nil
	}
	docs := make([]GuidelineDoc, 0, len(guidelinePaths))
	totalBytes := 0
	read := func(rel string) (string, error) {
		limit := maxGuidelineFileBytes
		if left := maxGuidelineTotalBytes - totalBytes; left < limit {
			limit = left
		}
		if limit <= 0 {
			return "", nil
		}
		body, raw, err := readGuideline(dir, rel, limit)
		if err != nil {
			return "", err
		}
		totalBytes += raw
		return body, nil
	}
	for _, name := range guidelinePaths {
		if err := ctx.Err(); err != nil {
			return docs, err
		}
		if totalBytes >= maxGuidelineTotalBytes {
			break
		}
		body, err := read(name)
		if err != nil {
			return docs, err
		}
		if body == "" {
			continue
		}
		docs = append(docs, GuidelineDoc{Path: filepath.ToSlash(name), Body: body})
	}

	seen := make(map[string]bool)
	readSkills := 0
	for _, root := range skillRoots {
		if readSkills >= maxGuidelineSkillDocs || totalBytes >= maxGuidelineTotalBytes {
			return docs, nil
		}
		skillRoot := filepath.Join(dir, filepath.FromSlash(root))
		info, statErr := os.Lstat(skillRoot)
		if statErr != nil && !os.IsNotExist(statErr) {
			return docs, statErr
		}
		if statErr != nil || !info.IsDir() {
			continue
		}
		entries, err := os.ReadDir(skillRoot)
		if err != nil {
			return docs, err
		}
		names := make([]string, 0, len(entries))
		for _, entry := range entries {
			if !entry.IsDir() || seen[entry.Name()] {
				continue
			}
			seen[entry.Name()] = true
			names = append(names, entry.Name())
		}
		sort.Strings(names)
		for _, name := range names {
			if err := ctx.Err(); err != nil {
				return docs, err
			}
			if readSkills >= maxGuidelineSkillDocs || totalBytes >= maxGuidelineTotalBytes {
				break
			}
			rel := root + "/" + name + "/SKILL.md"
			body, err := read(rel)
			if err != nil {
				return docs, err
			}
			if body == "" {
				continue
			}
			readSkills++
			docs = append(docs, GuidelineDoc{Path: rel, Body: body})
		}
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

// readGuideline returns one trimmed document and the raw byte count consumed.
// A missing file or a symlink or non-regular file is absent, not an error.
// Every component below dir is checked with Lstat so a committed symlink
// cannot leak host files into the untrusted brief. Existing files that cannot
// be opened or read return an error so callers do not ground conventions
// against partial documents.
func readGuideline(root, rel string, limit int) (string, int, error) {
	parts := strings.Split(filepath.ToSlash(rel), "/")
	current := root
	for index, part := range parts {
		if part == "" || part == "." || part == ".." {
			return "", 0, nil
		}
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if err != nil {
			if os.IsNotExist(err) {
				return "", 0, nil
			}
			return "", 0, err
		}
		if index < len(parts)-1 {
			if !info.IsDir() {
				return "", 0, nil
			}
			continue
		}
		if !info.Mode().IsRegular() {
			return "", 0, nil
		}
	}
	file, err := os.Open(current)
	if err != nil {
		if os.IsNotExist(err) {
			return "", 0, nil
		}
		return "", 0, err
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, int64(limit)))
	if err != nil {
		return "", 0, err
	}
	return strings.TrimSpace(string(data)), len(data), nil
}
