package review

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/Raist90/triage/backend/internal/diff"
)

// Field limits in runes enforced by Validate and documented in the guide.
const (
	MaxTitleRunes          = 120
	MaxClaimRunes          = 800
	MaxSuggestionRunes     = 1000
	MaxEvidenceRunes       = 1000
	MaxGuidelineRunes      = 200
	MaxGuidelineQuoteRunes = 600
	MaxSummaryRunes        = 400
)

// MaxSignatureRunes caps the optional display signature on MCP artifacts.
const MaxSignatureRunes = 80

// Reasons a finding is hidden. They are part of the artifact and stable on
// purpose: changing one is a contract change, not a wording tweak.
const (
	reasonInvalidField       = "invalid_field"
	reasonSeverityRule       = "severity_rule"
	reasonGuidelineMismatch  = "guideline_mismatch"
	reasonFileNotChanged     = "file_not_changed"
	reasonNoEvidence         = "no_evidence"
	reasonEvidenceNotChanged = "evidence_not_changed"
	reasonDuplicate          = "duplicate"
)

// Grounding is the server-side truth a review is checked against. Files is the
// parsed pull request diff. Guidelines are the exact documents read from the
// repository's convention files.
type Grounding struct {
	Files      []diff.File
	Guidelines []GuidelineDoc
}

// Sanitize enforces the output contract on a parsed review: known enums, string
// limits, dedupe, evidence grounding against the real diff, server-owned lines
// and IDs, and the verdict override. Every validated, distinct finding is kept;
// only duplicates and ungrounded findings are dropped.
//
// The model never supplies a line number. It quotes a changed line, and the
// server resolves the line from that quote. A finding whose quote is not on the
// changed side of the diff is hidden and counted. Convention findings must also
// quote a real guideline rule. Every hidden finding is recorded in Dropped.
func Sanitize(r Review, grounding Grounding) Review {
	out := Review{Omitted: r.Omitted}
	index := buildGroundIndex(grounding.Files)
	seen := make(map[string]struct{}, len(r.Findings))
	kept := make([]Finding, 0, len(r.Findings))

	drop := func(finding Finding, reason string) {
		out.Dropped = append(out.Dropped, DroppedFinding{
			Title:          finding.Title,
			Severity:       finding.Severity,
			File:           finding.File,
			Line:           finding.Line,
			Evidence:       finding.Evidence,
			Guideline:      finding.Guideline,
			GuidelineQuote: finding.GuidelineQuote,
			Reason:         reason,
		})
	}

	for _, finding := range r.Findings {
		finding.File = normalizeFindingPath(finding.File)
		finding.Category = normalizeCategory(finding.Category)

		if !finding.Severity.Valid() || !finding.Category.Valid() {
			if finding.Severity == SeverityBlocking {
				out.UnverifiedBlocking++
			}
			drop(finding, reasonInvalidField)
			continue
		}
		if finding.Category == CategoryConventions && finding.Severity == SeverityBlocking {
			out.UnverifiedBlocking++
			drop(finding, reasonSeverityRule)
			continue
		}
		if finding.Category == CategoryConventions {
			path, ok := resolveGuidelineQuote(grounding.Guidelines, finding.GuidelineQuote)
			if !ok {
				if finding.Severity == SeverityBlocking {
					out.UnverifiedBlocking++
				}
				drop(finding, reasonGuidelineMismatch)
				continue
			}
			finding.Guideline = path
		}

		grounded, reason := index.ground(finding)
		if reason != "" {
			out.Unverified++
			if finding.Severity == SeverityBlocking {
				out.UnverifiedBlocking++
			}
			drop(finding, reason)
			continue
		}

		key := dedupeKey(grounded)
		if _, duplicate := seen[key]; duplicate {
			if grounded.Severity == SeverityBlocking {
				out.UnverifiedBlocking++
			}
			out.Omitted++
			drop(grounded, reasonDuplicate)
			continue
		}
		seen[key] = struct{}{}
		kept = append(kept, grounded)
	}

	// Highest severity first, then a stable file, line and title order so two
	// runs over the same findings produce the same list and IDs.
	sort.SliceStable(kept, func(i, j int) bool {
		left, right := kept[i], kept[j]
		if severityRank(left.Severity) != severityRank(right.Severity) {
			return severityRank(left.Severity) < severityRank(right.Severity)
		}
		if left.File != right.File {
			return left.File < right.File
		}
		if left.Line != right.Line {
			return left.Line < right.Line
		}
		return left.Title < right.Title
	})
	findings := kept

	for index := range findings {
		findings[index].ID = fmt.Sprintf("F%d", index+1)
		findings[index].Anchored = true
	}
	out.Findings = findings

	out.Verdict.SafeToMerge = r.Verdict.SafeToMerge
	out.Verdict.Summary = strings.TrimSpace(r.Verdict.Summary)
	if out.Verdict.Summary == "" {
		switch {
		case len(findings) == 0 && out.UnverifiedBlocking > 0:
			out.Verdict.Summary = "A blocking finding could not be verified against the changed code."
		case len(findings) == 0 && out.Unverified > 0:
			out.Verdict.Summary = "No finding could be verified against the changed code."
		default:
			out.Verdict.Summary = fallbackSummary(findings)
		}
	}

	ApplyVerdictRule(&out)
	return out
}

// ApplyVerdictRule enforces the server-owned safeToMerge rule. A blocking
// finding or an unverified blocking finding always wins; an empty review with
// nothing blocking may become safe only when no submitted finding was dropped
// or left unverified. A partial review keeps the model's unsafe verdict.
// delete_finding calls it after removing a finding so the verdict stays
// consistent without reparsing the diff.
func ApplyVerdictRule(r *Review) {
	blocking := false
	for _, finding := range r.Findings {
		if finding.Severity == SeverityBlocking {
			blocking = true
			break
		}
	}
	if blocking || r.UnverifiedBlocking > 0 {
		if r.Verdict.SafeToMerge {
			r.Verdict.Overridden = true
		}
		r.Verdict.SafeToMerge = false
	}
	clean := len(r.Findings) == 0 && len(r.Dropped) == 0 && r.Unverified == 0 && r.UnverifiedBlocking == 0
	if clean && !r.Verdict.SafeToMerge {
		r.Verdict.SafeToMerge = true
		r.Verdict.Overridden = true
	}
}

func severityRank(severity Severity) int {
	switch severity {
	case SeverityBlocking:
		return 0
	case SeverityWarning:
		return 1
	case SeverityNitpick:
		return 2
	default:
		return 3
	}
}

func fallbackSummary(findings []Finding) string {
	if len(findings) == 0 {
		return "Review completed."
	}
	counts := map[Severity]int{}
	for _, finding := range findings {
		counts[finding.Severity]++
	}
	parts := make([]string, 0, 4)
	for _, severity := range []Severity{SeverityBlocking, SeverityWarning, SeverityNitpick, SeverityPraise} {
		if counts[severity] > 0 {
			parts = append(parts, fmt.Sprintf("%d %s", counts[severity], severity))
		}
	}
	return fmt.Sprintf("Review found %s.", strings.Join(parts, ", "))
}

// resolveGuidelineQuote finds the guideline document that contains the quoted
// rule and returns its repo-relative path. The quote is the evidence: a model
// that names the wrong file or formats the path differently still keeps a real
// rule, while an invented rule is rejected. The first document in reading order
// wins.
func resolveGuidelineQuote(guidelines []GuidelineDoc, raw string) (string, bool) {
	quote := normalizeWhitespace(raw)
	if quote == "" {
		return "", false
	}
	for _, doc := range guidelines {
		if strings.Contains(normalizeWhitespace(doc.Body), quote) {
			return normalizeFindingPath(doc.Path), true
		}
	}
	return "", false
}

// normalizeFindingPath puts a model-supplied path into the same shape diff.Parse
// uses: no a/ or b/ prefix, no redundant segments.
func normalizeFindingPath(name string) string {
	value := strings.TrimSpace(name)
	value = strings.Trim(value, "`")
	value = strings.TrimSpace(value)
	value = strings.TrimPrefix(value, "a/")
	value = strings.TrimPrefix(value, "b/")
	value = strings.TrimPrefix(value, "./")
	for strings.Contains(value, "//") {
		value = strings.ReplaceAll(value, "//", "/")
	}
	return value
}

// normalizeWhitespace makes copied code comparable without letting indentation
// or spacing changes hide a mismatch.
func normalizeWhitespace(value string) string {
	return strings.Join(strings.Fields(value), " ")
}

// normalizeCategory maps the legacy risk value to correctness and leaves every
// other value unchanged so invalid categories still fail validation.
func normalizeCategory(category Category) Category {
	if category == CategoryRisk {
		return CategoryCorrectness
	}
	return category
}

func dedupeKey(finding Finding) string {
	return strings.Join([]string{
		finding.File,
		string(normalizeCategory(finding.Category)),
		normalizeWhitespace(strings.ToLower(finding.Title)),
		strconv.Itoa(finding.Line),
		normalizeWhitespace(finding.Evidence),
	}, "\x00")
}

// Validate rejects fields over their contract limits. It returns every
// violation so the caller can report them in one tool error; finding text is
// never silently truncated.
func Validate(r Review) error {
	var problems []string
	check := func(label, value string, limit int) {
		if count := len([]rune(value)); count > limit {
			problems = append(problems, fmt.Sprintf("%s is %d characters; the limit is %d", label, count, limit))
		}
	}
	check("verdict.summary", strings.TrimSpace(r.Verdict.Summary), MaxSummaryRunes)
	for index, finding := range r.Findings {
		prefix := fmt.Sprintf("findings[%d]", index)
		if strings.TrimSpace(finding.Title) == "" {
			problems = append(problems, prefix+".title is required")
		}
		if strings.TrimSpace(finding.Claim) == "" {
			problems = append(problems, prefix+".claim is required")
		}
		check(prefix+".title", finding.Title, MaxTitleRunes)
		check(prefix+".claim", finding.Claim, MaxClaimRunes)
		check(prefix+".suggestion", finding.Suggestion, MaxSuggestionRunes)
		check(prefix+".evidence", finding.Evidence, MaxEvidenceRunes)
		check(prefix+".guideline", finding.Guideline, MaxGuidelineRunes)
		check(prefix+".guidelineQuote", finding.GuidelineQuote, MaxGuidelineQuoteRunes)
	}
	if len(problems) > 0 {
		return fmt.Errorf("%s", strings.Join(problems, "; "))
	}
	return nil
}
