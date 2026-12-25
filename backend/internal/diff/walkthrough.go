package diff

import (
	"fmt"
	"path"
	"sort"
	"strings"
)

// Walkthrough is the deterministic review path: an ordered, exhaustive
// partition of a pull request's changed hunks into commit-sized steps. It is a
// navigation aid, not a verdict; every changed hunk belongs to exactly one
// step, and files without renderable hunks still appear in the mechanical step.
type Walkthrough struct {
	Steps []WalkthroughStep `json:"steps"`
}

// WalkthroughStep is one synthetic commit. Hunks indexes into the owning
// file's Hunk slice; an empty slice means the file has nothing to render
// (binary or an empty patch). Files stay in first-appearance order.
type WalkthroughStep struct {
	ID        string            `json:"id"`
	Title     string            `json:"title"`
	Files     []WalkthroughFile `json:"files"`
	Additions int               `json:"additions"`
	Deletions int               `json:"deletions"`
}

// WalkthroughFile names one file in a step. OldPath is set when the pull
// request renamed the file.
type WalkthroughFile struct {
	Path    string `json:"path"`
	OldPath string `json:"oldPath,omitempty"`
	Hunks   []int  `json:"hunks"`
}

// walkthroughMaxSourceSteps caps source steps. Tests and mechanical changes
// get their own steps.
const walkthroughMaxSourceSteps = 9

// walkthroughUnit is one assignable piece of the diff. hunk is -1 for a file
// with no renderable hunks so binary files still appear in the path.
type walkthroughUnit struct {
	file int
	hunk int
}

type walkthroughGroup struct {
	title string
	units []walkthroughUnit
}

// BuildWalkthrough groups files into steps ordered by focus and file kind.
func BuildWalkthrough(files []File) *Walkthrough {
	if len(files) == 0 {
		return nil
	}

	source := make([]walkthroughGroup, 0, len(files))
	var tests []walkthroughUnit
	var mechanical []walkthroughUnit

	for index := range files {
		units := fileUnits(index, files[index])
		switch walkthroughCategory(files[index]) {
		case "test":
			tests = append(tests, units...)
		case "mechanical":
			mechanical = append(mechanical, units...)
		default:
			source = append(source, walkthroughGroup{
				title: "Update " + path.Base(files[index].Path),
				units: units,
			})
		}
	}

	sort.SliceStable(source, func(a, b int) bool {
		left, right := files[source[a].units[0].file], files[source[b].units[0].file]
		if score(left) != score(right) {
			return score(left) > score(right)
		}
		return left.Path < right.Path
	})

	if len(source) > walkthroughMaxSourceSteps {
		keep := walkthroughMaxSourceSteps - 1
		merged := make([]walkthroughUnit, 0)
		for _, group := range source[keep:] {
			merged = append(merged, group.units...)
		}
		source = append(source[:keep], walkthroughGroup{
			title: "Other source changes",
			units: merged,
		})
	}

	steps := make([]WalkthroughStep, 0, len(source)+2)
	for _, group := range source {
		steps = append(steps, newWalkthroughStep(len(steps), files, group.units, group.title))
	}
	if len(tests) > 0 {
		steps = append(steps, newWalkthroughStep(len(steps), files, tests, "Update tests"))
	}
	if len(mechanical) > 0 {
		steps = append(steps, newWalkthroughStep(len(steps), files, mechanical, "Mechanical changes"))
	}

	return &Walkthrough{Steps: steps}
}

func score(file File) int {
	if file.Review == nil {
		return 0
	}
	return file.Review.Score
}

func fileUnits(index int, file File) []walkthroughUnit {
	if len(file.Hunks) == 0 {
		return []walkthroughUnit{{file: index, hunk: -1}}
	}
	units := make([]walkthroughUnit, len(file.Hunks))
	for hunk := range file.Hunks {
		units[hunk] = walkthroughUnit{file: index, hunk: hunk}
	}
	return units
}

func walkthroughCategory(file File) string {
	if file.Binary ||
		len(file.Hunks) == 0 ||
		contains(file.Kinds, KindGenerated) ||
		contains(file.Kinds, KindDocs) {
		return "mechanical"
	}
	if contains(file.Kinds, KindTest) {
		return "test"
	}
	return "source"
}

// newWalkthroughStep folds units into one step. Files keep first-appearance
// order, and hunks stay in patch order.
func newWalkthroughStep(index int, files []File, units []walkthroughUnit, title string) WalkthroughStep {
	step := WalkthroughStep{
		ID:    fmt.Sprintf("step-%d", index+1),
		Title: normalizeStepTitle(title),
		Files: make([]WalkthroughFile, 0, 2),
	}
	byPath := make(map[string]int)
	for _, unit := range units {
		file := files[unit.file]
		entry, ok := byPath[file.Path]
		if !ok {
			step.Files = append(step.Files, WalkthroughFile{
				Path:    file.Path,
				OldPath: file.OldPath,
				Hunks:   make([]int, 0, 1),
			})
			entry = len(step.Files) - 1
			byPath[file.Path] = entry
		}
		if unit.hunk < 0 {
			step.Additions += file.Additions
			step.Deletions += file.Deletions
			continue
		}
		hunk := file.Hunks[unit.hunk]
		added, deleted := hunkStats(hunk)
		step.Additions += added
		step.Deletions += deleted
		step.Files[entry].Hunks = append(step.Files[entry].Hunks, unit.hunk)
	}
	for index := range step.Files {
		sort.Ints(step.Files[index].Hunks)
	}
	return step
}

func hunkStats(hunk Hunk) (added, deleted int) {
	for _, line := range hunk.Lines {
		switch line.Kind {
		case "add":
			added++
		case "del":
			deleted++
		}
	}
	return added, deleted
}

// normalizeStepTitle folds a generated title onto one line. Length is the
// sidebar's problem: it truncates with CSS, so the full title stays in the
// payload and in the row's tooltip.
func normalizeStepTitle(title string) string {
	return strings.TrimSpace(strings.ReplaceAll(title, "\n", " "))
}
