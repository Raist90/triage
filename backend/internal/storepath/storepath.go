// Package storepath validates path segments used by Triage's on-disk stores.
package storepath

import "regexp"

var segmentPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)

// ValidSegment reports whether segment is safe as a single path component.
func ValidSegment(segment string) bool {
	return segmentPattern.MatchString(segment) && segment != "." && segment != ".."
}

// ValidIdentity reports whether owner, repo and number form a safe PR key.
func ValidIdentity(owner, repo string, number int) bool {
	return ValidSegment(owner) && ValidSegment(repo) && number > 0
}
