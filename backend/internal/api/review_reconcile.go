package api

import (
	"context"
	"os/exec"
	"regexp"
	"strconv"

	"github.com/Raist90/triage/backend/internal/review"
)

type gitHunk struct {
	oldStart int
	oldCount int
	newStart int
	newCount int
}

var hunkHeaderPattern = regexp.MustCompile(`^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@`)

// reconcileDismissals shifts active dismissals into currentHead coordinates or
// expires them when the cited hunk changed. Expired entries stay expired.
func (s *Server) reconcileDismissals(ctx context.Context, owner, repo string, number int, workdir, currentHead string) ([]review.DismissedFinding, error) {
	if s.dismissals == nil {
		return []review.DismissedFinding{}, nil
	}
	return s.dismissals.Update(owner, repo, number, func(entries []review.DismissedFinding) ([]review.DismissedFinding, error) {
		for index := range entries {
			entry := &entries[index]
			if entry.InvalidatedHead != "" || entry.CheckedHead == currentHead {
				continue
			}
			if currentHead == "" || entry.CheckedHead == "" {
				entry.InvalidatedHead = currentHead
				continue
			}
			hunks, valid, err := dismissalDiff(ctx, workdir, entry.CheckedHead, currentHead, entry.Finding.File)
			if err != nil {
				return nil, err
			}
			if !valid {
				entry.InvalidatedHead = currentHead
				continue
			}
			start := entry.Finding.Line - 3
			end := max(entry.Finding.EndLine, entry.Finding.Line) + 3
			overlaps := false
			for _, hunk := range hunks {
				if hunk.oldCount <= 0 {
					continue
				}
				hunkEnd := hunk.oldStart + hunk.oldCount - 1
				if hunk.oldStart <= end && hunkEnd >= start {
					overlaps = true
					break
				}
			}
			if overlaps {
				entry.InvalidatedHead = currentHead
				continue
			}
			entry.Finding.Line = shiftLine(entry.Finding.Line, hunks)
			if entry.Finding.EndLine > 0 {
				entry.Finding.EndLine = shiftLine(entry.Finding.EndLine, hunks)
			}
			entry.CheckedHead = currentHead
		}
		return entries, nil
	})
}

// dismissalDiff returns the zero-context hunks between two heads for path.
// valid is false when the file is removed or renamed by the current head.
func dismissalDiff(ctx context.Context, workdir, checkedHead, currentHead, path string) ([]gitHunk, bool, error) {
	if path == "" {
		return nil, false, nil
	}
	exists := exec.CommandContext(ctx, "git", "-C", workdir, "cat-file", "-e", currentHead+":"+path)
	if err := exists.Run(); err != nil {
		if ctx.Err() != nil {
			return nil, false, ctx.Err()
		}
		return nil, false, nil
	}
	output, err := exec.CommandContext(ctx, "git", "-C", workdir, "diff", "--no-ext-diff", "--no-color", "--unified=0", checkedHead, currentHead, "--", path).Output()
	if err != nil {
		if ctx.Err() != nil {
			return nil, false, ctx.Err()
		}
		return nil, false, nil
	}
	var hunks []gitHunk
	for _, line := range splitLines(string(output)) {
		match := hunkHeaderPattern.FindStringSubmatch(line)
		if match == nil {
			continue
		}
		hunk := gitHunk{
			oldStart: atoiOr(match[1], 0),
			oldCount: 1,
			newStart: atoiOr(match[3], 0),
			newCount: 1,
		}
		if match[2] != "" {
			hunk.oldCount = atoiOr(match[2], 0)
		}
		if match[4] != "" {
			hunk.newCount = atoiOr(match[4], 0)
		}
		hunks = append(hunks, hunk)
	}
	return hunks, true, nil
}

func shiftLine(line int, hunks []gitHunk) int {
	if line <= 0 {
		return line
	}
	for _, hunk := range hunks {
		delta := hunk.newCount - hunk.oldCount
		threshold := hunk.oldStart + max(hunk.oldCount, 1)
		if line >= threshold {
			line += delta
		}
	}
	if line < 1 {
		return 1
	}
	return line
}

func splitLines(text string) []string {
	var lines []string
	start := 0
	for index := 0; index <= len(text); index++ {
		if index == len(text) || text[index] == '\n' {
			if index > start {
				lines = append(lines, text[start:index])
			}
			start = index + 1
		}
	}
	return lines
}

func atoiOr(raw string, fallback int) int {
	value, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return value
}
