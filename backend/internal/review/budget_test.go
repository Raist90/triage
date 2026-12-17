package review

import (
	"strings"
	"testing"
)

func TestTruncateAtLine(t *testing.T) {
	cases := []struct {
		name  string
		value string
		limit int
		want  string
		cut   bool
	}{
		{"fits", "line one", 20, "line one", false},
		{"newline cut", "line one\nline two", 12, "line one", true},
		{"no newline", "abcdef", 3, "abc", true},
		{"multi-byte rune", "éé", 3, "é", true},
		{"single multi-byte rune", "é", 1, "", true},
		{"zero limit", "abcdef", 0, "abcdef", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, cut := truncateAtLine(tc.value, tc.limit)
			if got != tc.want || cut != tc.cut {
				t.Fatalf("truncateAtLine(%q, %d) = %q, %v; want %q, %v", tc.value, tc.limit, got, cut, tc.want, tc.cut)
			}
		})
	}
}

func TestTruncateMarked(t *testing.T) {
	if got := truncateMarked("short", 20); got != "short" {
		t.Fatalf("fits = %q", got)
	}
	value := strings.Repeat("guideline line with text\n", 40)
	got := truncateMarked(value, 128)
	if len(got) > 128 {
		t.Fatalf("marked = %d bytes, limit 128", len(got))
	}
	if !strings.HasSuffix(got, truncationMarker) {
		t.Fatalf("marked output missing marker: %q", got)
	}

	for _, limit := range []int{1, 3, 8, len(truncationMarker)} {
		got := truncateMarked(value, limit)
		if len(got) > limit {
			t.Fatalf("small limit %d: got %d bytes %q", limit, len(got), got)
		}
	}
	if got := truncateMarked(value, 0); got != value {
		t.Fatal("zero limit must leave the value alone")
	}
}
