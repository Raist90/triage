package review

import (
	"strings"

	"github.com/Raist90/triage/backend/internal/diff"
)

// Sides a GitHub review comment can anchor to.
const (
	CommentSideRight = "RIGHT"
	CommentSideLeft  = "LEFT"
)

// CommentTarget resolves the diff side a finding's line lives on. The added
// side wins when the number exists on both, matching grounding and the
// webview's anchor rule. False means the line is not in any hunk.
func CommentTarget(files []diff.File, finding Finding) (string, bool) {
	if finding.Line <= 0 {
		return "", false
	}
	ground, ok := buildGroundIndex(files).files[normalizeFindingPath(finding.File)]
	if !ok {
		return "", false
	}
	if _, ok := ground.NewLines[finding.Line]; ok {
		return CommentSideRight, true
	}
	if _, ok := ground.OldLines[finding.Line]; ok {
		return CommentSideLeft, true
	}
	return "", false
}

const findingMarkerPrefix = "<!-- triage:finding:"
const findingMarkerSuffix = " -->"

// CommentBody renders one finding as a GitHub review comment: severity and
// title, the claim, and the suggestion. The first line is a hidden marker that
// ties the comment back to the finding, so the diff can render the comment
// instead of the finding once it is published. It never posts a suggestion
// block: a ```suggestion fence would be a one-click change on GitHub, so any
// such fence is downgraded to a plain code fence.
func CommentBody(finding Finding) string {
	title := strings.TrimSpace(finding.Title)
	claim := strings.TrimSpace(finding.Claim)
	suggestion := strings.TrimSpace(finding.Suggestion)
	if title == "" && claim == "" && suggestion == "" {
		return ""
	}

	var body strings.Builder
	if finding.ID != "" {
		body.WriteString(findingMarkerPrefix)
		body.WriteString(finding.ID)
		body.WriteString(findingMarkerSuffix)
		body.WriteString("\n\n")
	}
	switch {
	case title != "" && finding.Severity != "":
		body.WriteString("**[" + string(finding.Severity) + "] " + title + "**\n\n")
	case title != "":
		body.WriteString("**" + title + "**\n\n")
	case finding.Severity != "":
		body.WriteString("**[" + string(finding.Severity) + "]**\n\n")
	}
	if claim != "" {
		body.WriteString(claim)
		body.WriteString("\n\n")
	}
	if suggestion != "" {
		body.WriteString(suggestion)
		body.WriteString("\n\n")
	}
	return strings.TrimSpace(defuseSuggestionFence(body.String()))
}

// defuseSuggestionFence turns every GitHub suggestion fence in body into a
// plain code fence. GitHub treats a fenced block as an applyable suggestion
// when the info string after the whole fence run is exactly "suggestion",
// whatever the fence length and whether it uses backticks or tildes.
func defuseSuggestionFence(body string) string {
	lines := strings.Split(body, "\n")
	for index, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || (trimmed[0] != '`' && trimmed[0] != '~') {
			continue
		}
		fence := trimmed[0]
		run := 0
		for run < len(trimmed) && trimmed[run] == fence {
			run++
		}
		if run < 3 {
			continue
		}
		if !strings.EqualFold(strings.TrimSpace(trimmed[run:]), "suggestion") {
			continue
		}
		lines[index] = strings.Replace(line, trimmed, strings.Repeat(string(fence), 3), 1)
	}
	return strings.Join(lines, "\n")
}

// ParseFindingMarker splits the hidden finding marker off a published comment.
// The body is returned unchanged when the comment was not written by Triage or
// the marker was edited away.
func ParseFindingMarker(body string) (findingID, rest string) {
	if !strings.HasPrefix(body, findingMarkerPrefix) {
		return "", body
	}
	tail := body[len(findingMarkerPrefix):]
	end := strings.Index(tail, findingMarkerSuffix)
	if end <= 0 {
		return "", body
	}
	id := tail[:end]
	if id[0] != 'F' {
		return "", body
	}
	for _, char := range id[1:] {
		if char < '0' || char > '9' {
			return "", body
		}
	}
	rest = tail[end+len(findingMarkerSuffix):]
	rest = strings.TrimPrefix(rest, "\n\n")
	rest = strings.TrimPrefix(rest, "\n")
	return id, rest
}
