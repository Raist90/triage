package review

import (
	"fmt"
	"sort"
	"strings"

	"github.com/Raist90/triage/backend/internal/diff"
)

const (
	maxFindings = 12
	maxPraise   = 2

	maxTitleRunes          = 120
	maxClaimRunes          = 800
	maxSuggestionRunes     = 1000
	maxEntityRunes         = 160
	maxEvidenceRunes       = 1000
	maxGuidelineRunes      = 200
	maxGuidelineQuoteRunes = 600
	maxSummaryRunes        = 400
)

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
	reasonCap                = "cap"
)

// Grounding is the server-side truth a review is checked against. Files is the
// parsed pull request diff, including sem's entity ranges. Guidelines are the
// exact documents read from the repository's convention files.
type Grounding struct {
	Files      []diff.File
	Guidelines []GuidelineDoc
}

// Sanitize enforces the output contract on a parsed review: known enums, string
// limits, dedupe, the 12-finding and 2-praise caps, evidence grounding against
// the real diff and sem's changed entities, server-owned lines and IDs, and the
// verdict override.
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
	if len(kept) > maxFindings {
		for _, finding := range kept[maxFindings:] {
			out.Omitted++
			drop(finding, reasonCap)
		}
		kept = kept[:maxFindings]
	}

	// Praise is the most common noise, so it is capped after the severity sort
	// has already put the useful findings first.
	praise := 0
	findings := make([]Finding, 0, len(kept))
	for _, finding := range kept {
		if finding.Severity == SeverityPraise {
			praise++
			if praise > maxPraise {
				out.Omitted++
				drop(finding, reasonCap)
				continue
			}
		}
		findings = append(findings, finding)
	}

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
// nothing blocking cannot stay unsafe. delete_finding calls it after removing a
// finding so the verdict stays consistent without reparsing the diff.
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
	if len(r.Findings) == 0 && !r.Verdict.SafeToMerge && r.UnverifiedBlocking == 0 {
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

func dedupeKey(finding Finding) string {
	return strings.Join([]string{
		finding.File,
		normalizeEntityName(finding.Entity),
		string(finding.Category),
		normalizeWhitespace(strings.ToLower(finding.Title)),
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
	check("verdict.summary", strings.TrimSpace(r.Verdict.Summary), maxSummaryRunes)
	for index, finding := range r.Findings {
		prefix := fmt.Sprintf("findings[%d]", index)
		check(prefix+".title", finding.Title, maxTitleRunes)
		check(prefix+".claim", finding.Claim, maxClaimRunes)
		check(prefix+".suggestion", finding.Suggestion, maxSuggestionRunes)
		check(prefix+".entity", finding.Entity, maxEntityRunes)
		check(prefix+".evidence", finding.Evidence, maxEvidenceRunes)
		check(prefix+".guideline", finding.Guideline, maxGuidelineRunes)
		check(prefix+".guidelineQuote", finding.GuidelineQuote, maxGuidelineQuoteRunes)
	}
	if len(problems) > 0 {
		return fmt.Errorf("%s", strings.Join(problems, "; "))
	}
	return nil
}
