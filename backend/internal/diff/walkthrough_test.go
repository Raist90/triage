package diff

import (
	"strings"
	"testing"
)

func walkthroughFile(path string, kinds []string) File {
	patch := "--- a/" + path + "\n+++ b/" + path + "\n@@ -1,2 +1,3 @@\n context\n-old line\n+new line\n+added line\n"
	file := File{
		Path:  path,
		Kinds: kinds,
		Patch: patch,
		Hunks: BuildHunksFor(path, patch),
	}
	for _, hunk := range file.Hunks {
		added, deleted := hunkStats(hunk)
		file.Additions += added
		file.Deletions += deleted
	}
	return file
}

func assertCoverage(t *testing.T, files []File, walkthrough *Walkthrough) {
	t.Helper()
	seen := make(map[[2]int]int)
	for _, step := range walkthrough.Steps {
		for _, file := range step.Files {
			index := -1
			for candidate := range files {
				if files[candidate].Path == file.Path {
					index = candidate
					break
				}
			}
			if index < 0 {
				t.Fatalf("step %q names unknown file %q", step.Title, file.Path)
			}
			for _, hunk := range file.Hunks {
				if hunk < 0 || hunk >= len(files[index].Hunks) {
					t.Fatalf("step %q hunk %d out of range for %s", step.Title, hunk, file.Path)
				}
				seen[[2]int{index, hunk}]++
			}
		}
	}
	for index, file := range files {
		if len(file.Hunks) == 0 {
			continue
		}
		for hunk := range file.Hunks {
			if seen[[2]int{index, hunk}] != 1 {
				t.Fatalf("%s hunk %d appears %d times, want exactly once", file.Path, hunk, seen[[2]int{index, hunk}])
			}
		}
	}
}

func TestBuildWalkthroughCoversEveryHunkOnce(t *testing.T) {
	files := []File{
		walkthroughFile("src/a.go", nil),
		walkthroughFile("src/a_test.go", []string{KindTest}),
		walkthroughFile("docs/guide.md", []string{KindDocs}),
	}
	Prioritize(files)

	walkthrough := BuildWalkthrough(files)
	if walkthrough == nil || len(walkthrough.Steps) == 0 {
		t.Fatal("walkthrough is empty")
	}
	assertCoverage(t, files, walkthrough)

	if got := walkthrough.Steps[len(walkthrough.Steps)-1].Title; got != "Mechanical changes" {
		t.Fatalf("last step = %q, want mechanical changes", got)
	}
	var tests int
	for _, step := range walkthrough.Steps {
		if strings.HasPrefix(step.Title, "Update tests") {
			tests++
		}
	}
	if tests != 1 {
		t.Fatalf("test steps = %d, want 1", tests)
	}
}

func TestBuildWalkthroughOrdersSourceByFocus(t *testing.T) {
	low := walkthroughFile("src/low.go", nil)
	high := walkthroughFile("src/high.go", nil)
	low.Review = &FileReview{Score: 10, Band: bandLow}
	high.Review = &FileReview{Score: 80, Band: bandHigh}
	files := []File{low, high}

	walkthrough := BuildWalkthrough(files)
	if len(walkthrough.Steps) != 2 {
		t.Fatalf("steps = %d, want 2", len(walkthrough.Steps))
	}
	if walkthrough.Steps[0].Files[0].Path != "src/high.go" {
		t.Fatalf("first step = %+v, want high focus file", walkthrough.Steps[0])
	}
}

func TestBuildWalkthroughKeepsLongStepTitles(t *testing.T) {
	name := strings.Repeat("wide", 40)
	files := []File{walkthroughFile("src/"+name+".go", nil)}

	walkthrough := BuildWalkthrough(files)
	if got, want := walkthrough.Steps[0].Title, "Update "+name+".go"; got != want {
		t.Fatalf("title = %q, want the untruncated title", got)
	}
}

func TestBuildWalkthroughCapsSourceSteps(t *testing.T) {
	files := make([]File, 0, 12)
	for index := range 12 {
		files = append(files, walkthroughFile("src/file"+string(rune('a'+index))+".go", nil))
	}
	Prioritize(files)

	walkthrough := BuildWalkthrough(files)
	if len(walkthrough.Steps) > walkthroughMaxSourceSteps {
		t.Fatalf("steps = %d, want at most %d", len(walkthrough.Steps), walkthroughMaxSourceSteps)
	}
	if got := walkthrough.Steps[len(walkthrough.Steps)-1].Title; got != "Other source changes" {
		t.Fatalf("last step = %q, want other source changes", got)
	}
	assertCoverage(t, files, walkthrough)
}

func TestBuildWalkthroughSkipsEmptyDiff(t *testing.T) {
	if got := BuildWalkthrough(nil); got != nil {
		t.Fatalf("walkthrough = %+v, want nil", got)
	}
}
