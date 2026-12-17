package review

import (
	"strings"
	"unicode/utf8"
)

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
	cut := limit
	if index := strings.LastIndexByte(value[:limit], '\n'); index > 0 {
		cut = index
	} else {
		for cut > 0 && !utf8.RuneStart(value[cut]) {
			cut--
		}
	}
	return value[:cut], true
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
