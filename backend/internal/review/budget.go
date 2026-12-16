package review

import "strings"

const (
	minPartialBytes  = 4 << 10
	truncationMarker = "\n… [truncated]"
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
	marked, _ := truncateMarkedAt(value, limit)
	return marked
}

// truncateMarkedAt is truncateMarked plus whether the value was cut. When the
// limit cannot fit the marker, it returns the unmarked cut inside the limit.
func truncateMarkedAt(value string, limit int) (string, bool) {
	if limit <= 0 || len(value) <= limit {
		return value, false
	}
	if limit <= len(truncationMarker) {
		cut, _ := truncateAtLine(value, limit)
		return cut, true
	}
	cut, _ := truncateAtLine(value, limit-len(truncationMarker))
	return strings.TrimRight(cut, "\n") + truncationMarker, true
}
