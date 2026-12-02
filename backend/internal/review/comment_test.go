package review

import (
	"strings"
	"testing"

	"github.com/Raist90/triage/backend/internal/diff"
)

func TestCommentBodyRendersFinding(t *testing.T) {
	body := CommentBody(Finding{
		ID:         "F3",
		Title:      "Skipped commit",
		Severity:   SeverityBlocking,
		Claim:      "The early return skips the commit.",
		Suggestion: "Commit before returning.",
	})

	for _, want := range []string{
		"<!-- triage:finding:F3 -->",
		"**[blocking] Skipped commit**",
		"The early return skips the commit.",
		"Commit before returning.",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("body missing %q:\n%s", want, body)
		}
	}
	if strings.Contains(body, "```") {
		t.Fatalf("body must not carry a patch fence: %q", body)
	}
	if strings.HasSuffix(body, "\n") {
		t.Fatalf("body must not end with a newline: %q", body)
	}

	id, rest := ParseFindingMarker(body)
	if id != "F3" {
		t.Fatalf("finding id = %q, want F3", id)
	}
	if strings.Contains(rest, "triage:finding") {
		t.Fatalf("marker survived parsing: %q", rest)
	}
	if !strings.HasPrefix(rest, "**[blocking]") {
		t.Fatalf("rest = %q", rest)
	}
}

func TestParseFindingMarkerIgnoresForeignBodies(t *testing.T) {
	for _, body := range []string{
		"**[nit] Title**\n\nNo marker.",
		"<!-- triage:finding: -->\n\nEmpty id.",
		"<!-- triage:finding:F1x -->\n\nBad id.",
		"<!-- triage:finding:F1\n\nNo close.",
	} {
		id, rest := ParseFindingMarker(body)
		if id != "" || rest != body {
			t.Fatalf("body %q parsed as %q/%q", body, id, rest)
		}
	}
}

func TestCommentBodyWithoutSuggestion(t *testing.T) {
	body := CommentBody(Finding{Title: "Nit", Severity: SeverityNitpick, Claim: "Rename it."})
	if !strings.HasPrefix(body, "**[nitpick] Nit**\n\nRename it.") {
		t.Fatalf("body = %q", body)
	}
}

func TestCommentTargetPicksTheChangedSide(t *testing.T) {
	added := diff.File{
		Path:  "src/added.go",
		Hunks: diff.BuildHunksFor("src/added.go", "--- a/src/added.go\n+++ b/src/added.go\n@@ -1 +1 @@\n-old\n+new\n"),
	}
	removed := diff.File{
		Path:  "src/removed.go",
		Hunks: diff.BuildHunksFor("src/removed.go", "--- a/src/removed.go\n+++ b/src/removed.go\n@@ -3 +2,0 @@\n-gone\n"),
	}
	files := []diff.File{added, removed}

	if side, ok := CommentTarget(files, Finding{File: "src/added.go", Line: 1}); !ok || side != CommentSideRight {
		t.Fatalf("added line side = %q/%v, want RIGHT", side, ok)
	}
	if side, ok := CommentTarget(files, Finding{File: "src/removed.go", Line: 3}); !ok || side != CommentSideLeft {
		t.Fatalf("removed line side = %q/%v, want LEFT", side, ok)
	}
	if _, ok := CommentTarget(files, Finding{File: "src/added.go", Line: 2}); ok {
		t.Fatal("a line outside every changed hunk must not be a comment target")
	}
	if _, ok := CommentTarget(files, Finding{File: "src/other.go", Line: 1}); ok {
		t.Fatal("a file the diff does not change must not be a comment target")
	}
}

func TestCommentBodyWithoutTitleKeepsSeverity(t *testing.T) {
	body := CommentBody(Finding{ID: "F4", Severity: SeverityWarning, Claim: "Handle the error."})
	if !strings.HasPrefix(body, "<!-- triage:finding:F4 -->\n\n**[warning]**\n\nHandle the error.") {
		t.Fatalf("body = %q", body)
	}
}

func TestCommentBodyDropsEmptyFindings(t *testing.T) {
	if body := CommentBody(Finding{ID: "F5", Severity: SeverityBlocking}); body != "" {
		t.Fatalf("body = %q, want empty so publishing skips it", body)
	}
	if body := CommentBody(Finding{ID: "F6"}); body != "" {
		t.Fatalf("body = %q, want empty", body)
	}
}

func TestCommentBodyDefusesSuggestionFences(t *testing.T) {
	cases := []struct {
		name       string
		claim      string
		suggestion string
		// downgraded is the fence token expected on the opener line, exactly.
		downgraded string
	}{
		{
			name:       "triple backticks",
			claim:      "```Suggestion\nnot applyable\n```",
			suggestion: "```suggestion\nif item == nil {\n\treturn\n}\n```",
			downgraded: "```",
		},
		{
			name:       "four backticks",
			suggestion: "````suggestion\nif item == nil {\n\treturn\n}\n````",
			downgraded: "```",
		},
		{
			name:       "tilde fence",
			suggestion: "~~~suggestion\nif item == nil {\n\treturn\n}\n~~~",
			downgraded: "~~~",
		},
		{
			name:       "blockquoted fence",
			suggestion: "> ```suggestion\nif item == nil {\n\treturn\n}\n> ```",
			downgraded: "> ```",
		},
		{
			name:       "unordered list fence",
			suggestion: "- ```suggestion\nif item == nil {\n\treturn\n}\n- ```",
			downgraded: "- ```",
		},
		{
			name:       "ordered list fence",
			suggestion: "1. ```suggestion\nif item == nil {\n\treturn\n}\n1. ```",
			downgraded: "1. ```",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body := CommentBody(Finding{
				Title:      "Tighten the guard",
				Claim:      tc.claim,
				Suggestion: tc.suggestion,
			})
			lower := strings.ToLower(body)
			for _, opener := range []string{"```suggestion", "~~~suggestion"} {
				if strings.Contains(lower, opener) {
					t.Fatalf("body carries an applyable suggestion fence %q: %q", opener, body)
				}
			}
			lines := strings.Split(body, "\n")
			opener := -1
			for i := 0; i+3 < len(lines); i++ {
				if lines[i+1] == "if item == nil {" && lines[i+2] == "\treturn" && lines[i+3] == "}" {
					opener = i
					break
				}
			}
			if opener < 0 {
				t.Fatalf("suggestion text was lost: %q", body)
			}
			if lines[opener] != tc.downgraded {
				t.Fatalf("opener = %q, want %q: %q", lines[opener], tc.downgraded, body)
			}
		})
	}
}
