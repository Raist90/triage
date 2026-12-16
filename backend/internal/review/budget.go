package review

import "strings"

const (
	maxGuidelinesBytes = 12 << 10
	minPartialBytes    = 4 << 10
)

// truncateAtLine reports whether value had to be cut. The cut lands on the last
// newline so a line is never served in half.
func truncateAtLine(value string, limit int) (string, bool) {
	if limit <= 0 || len(value) <= limit {
		return value, false
	}
	cut := value[:limit]
	if index := strings.LastIndexByte(cut, '\n'); index > 0 {
		cut = cut[:index]
	}
	return cut, true
}

// truncateMarked cuts on a line boundary and appends a truncation marker, all
// inside limit bytes.
func truncateMarked(value string, limit int) string {
	if limit <= 0 || len(value) <= limit {
		return value
	}
	marker := "\n… [truncated]"
	cut, _ := truncateAtLine(value, limit-len(marker))
	return strings.TrimRight(cut, "\n") + marker
}
