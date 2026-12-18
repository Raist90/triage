package review

import (
	"fmt"
	"strconv"
	"strings"
)

// FindingKey is the durable finding fingerprint. It covers file, category,
// title and claim, ignoring line numbers, evidence and per-head IDs.
func FindingKey(f Finding) string {
	return strings.Join([]string{
		normalizeFindingPath(f.File),
		strings.ToLower(string(f.Category)),
		normalizeWhitespace(strings.ToLower(f.Title)),
		normalizeWhitespace(strings.ToLower(f.Claim)),
	}, "\x00")
}

// MatchesDismissal reports whether finding is the same concern as a dismissed
// snapshot. Matching ignores line numbers and IDs and stays lexical.
func MatchesDismissal(finding Finding, entry DismissedFinding) bool {
	if finding.Key != "" && entry.Key != "" && finding.Key == entry.Key {
		return true
	}
	if FindingKey(finding) == FindingKey(entry.Finding) {
		return true
	}
	if normalizeFindingPath(finding.File) == "" ||
		normalizeFindingPath(finding.File) != normalizeFindingPath(entry.Finding.File) {
		return false
	}
	if !strings.EqualFold(string(finding.Category), string(entry.Finding.Category)) {
		return false
	}
	title := normalizeWhitespace(strings.ToLower(finding.Title))
	claim := normalizeWhitespace(strings.ToLower(finding.Claim))
	return (title != "" && title == normalizeWhitespace(strings.ToLower(entry.Finding.Title))) ||
		(claim != "" && claim == normalizeWhitespace(strings.ToLower(entry.Finding.Claim)))
}

// AssignFindingKeys carries a stable key from prior findings, prior artifact
// dismissals or the ledger when the fingerprint matches, and otherwise
// allocates the next K<n> after the highest known key. Existing non-empty keys
// are kept. Duplicate fingerprints within the batch still receive distinct keys.
func AssignFindingKeys(findings []Finding, priorFindings []Finding, priorDismissed []DismissedFinding, ledger []DismissedFinding) []Finding {
	byFingerprint := map[string]string{}
	highest := 0
	record := func(finding Finding, key string) {
		if key == "" {
			return
		}
		if n, ok := keyNumber(key); ok && n > highest {
			highest = n
		}
		fingerprint := FindingKey(finding)
		if _, exists := byFingerprint[fingerprint]; !exists {
			byFingerprint[fingerprint] = key
		}
	}
	for _, finding := range priorFindings {
		record(finding, finding.Key)
	}
	for _, entry := range priorDismissed {
		record(entry.Finding, entry.Key)
	}
	for _, entry := range ledger {
		if entry.InvalidatedHead != "" {
			if n, ok := keyNumber(entry.Key); ok && n > highest {
				highest = n
			}
			continue
		}
		record(entry.Finding, entry.Key)
	}

	out := make([]Finding, len(findings))
	copy(out, findings)
	used := map[string]bool{}
	for _, finding := range out {
		if finding.Key != "" {
			used[finding.Key] = true
		}
	}
	for index := range out {
		if out[index].Key != "" {
			continue
		}
		if key, ok := byFingerprint[FindingKey(out[index])]; ok && !used[key] {
			out[index].Key = key
			used[key] = true
			continue
		}
		for {
			highest++
			key := fmt.Sprintf("K%d", highest)
			if used[key] {
				continue
			}
			out[index].Key = key
			used[key] = true
			break
		}
	}
	return out
}

func keyNumber(key string) (int, bool) {
	if !strings.HasPrefix(key, "K") {
		return 0, false
	}
	n, err := strconv.Atoi(strings.TrimPrefix(key, "K"))
	if err != nil || n <= 0 {
		return 0, false
	}
	return n, true
}

// BuildDismissedFindings renders active dismissals as untrusted data blocks
// within budget. Entries that do not fit are returned in Omitted.
func BuildDismissedFindings(entries []DismissedFinding, budget int) BoundedText {
	omitted := make([]string, 0)
	if len(entries) == 0 {
		return BoundedText{Omitted: omitted}
	}
	var out strings.Builder
	truncated := false
	for _, entry := range entries {
		block := renderDismissedFinding(entry)
		need := len(block)
		if out.Len() > 0 {
			need++
		}
		if budget <= 0 || out.Len()+need > budget {
			omitted = append(omitted, entry.Key)
			truncated = true
			continue
		}
		if out.Len() > 0 {
			out.WriteByte('\n')
		}
		out.WriteString(block)
	}
	text := out.String()
	return BoundedText{Text: text, Bytes: len(text), Truncated: truncated, Omitted: omitted}
}

func renderDismissedFinding(entry DismissedFinding) string {
	finding := entry.Finding
	return fmt.Sprintf("Key: %s\nSeverity: %s\nCategory: %s\nFile: %s\nLine: %d\nTitle: %s\nClaim: %s\n",
		entry.Key, finding.Severity, finding.Category, normalizeFindingPath(finding.File), finding.Line, finding.Title, finding.Claim)
}
