package review

import (
	"github.com/Raist90/triage/backend/internal/diff"
)

// groundIndex resolves a finding against the diff. The model may quote a line
// from a file or context the pull request never changed; grounding turns that
// into a hidden finding instead of a confident snippet.
type groundIndex struct {
	files map[string]*groundFile
}

type groundFile struct {
	Path     string
	NewLines map[int]string
	OldLines map[int]string
}

func buildGroundIndex(files []diff.File) *groundIndex {
	index := &groundIndex{files: make(map[string]*groundFile, len(files)*2)}
	for _, file := range files {
		ground := newGroundFile(file)
		if path := normalizeFindingPath(file.Path); path != "" {
			index.files[path] = ground
		}
		if path := normalizeFindingPath(file.OldPath); path != "" {
			index.files[path] = ground
		}
	}
	return index
}

func newGroundFile(file diff.File) *groundFile {
	hunks := file.Hunks
	if len(hunks) == 0 {
		hunks = diff.BuildHunksFor(file.Path, file.Patch)
	}
	ground := &groundFile{
		Path:     file.Path,
		NewLines: make(map[int]string),
		OldLines: make(map[int]string),
	}
	for _, hunk := range hunks {
		for _, line := range hunk.Lines {
			// Only added and deleted lines are evidence. A context line inside a
			// hunk is still unchanged code, and quoting it would let a finding
			// anchor to code the pull request did not change.
			text := normalizeWhitespace(line.Text)
			switch line.Kind {
			case "add":
				if line.NewNumber > 0 {
					ground.NewLines[line.NewNumber] = text
				}
			case "del":
				if line.OldNumber > 0 {
					ground.OldLines[line.OldNumber] = text
				}
			}
		}
	}
	return ground
}

// ground resolves the finding's evidence to a changed line. The returned reason
// is empty on success and one of the reason constants otherwise.
func (g *groundIndex) ground(finding Finding) (Finding, string) {
	file, ok := g.files[normalizeFindingPath(finding.File)]
	if !ok {
		return finding, reasonFileNotChanged
	}
	evidence := normalizeWhitespace(finding.Evidence)
	if evidence == "" {
		return finding, reasonNoEvidence
	}

	line, ok := findEvidenceLine(file, evidence, 0, 0)
	if !ok {
		return finding, reasonEvidenceNotChanged
	}

	finding.File = file.Path
	finding.Line = line
	finding.EndLine = 0
	return finding, ""
}

func findEvidenceLine(file *groundFile, evidence string, start, end int) (int, bool) {
	if line, ok := matchLine(file.NewLines, evidence, start, end); ok {
		return line, true
	}
	return matchLine(file.OldLines, evidence, start, end)
}

// matchLine returns the lowest matching line inside the optional range. File
// order is the tie-breaker, so duplicate lines resolve the same way every run.
func matchLine(lines map[int]string, evidence string, start, end int) (int, bool) {
	best := 0
	for number, text := range lines {
		if text != evidence {
			continue
		}
		if start > 0 && (number < start || number > end) {
			continue
		}
		if best == 0 || number < best {
			best = number
		}
	}
	return best, best != 0
}
