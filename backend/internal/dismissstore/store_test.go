package dismissstore

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/Raist90/triage/backend/internal/review"
)

func entry(key, title string) review.DismissedFinding {
	return review.DismissedFinding{
		Key: key,
		Finding: review.Finding{
			ID:       "F1",
			Key:      key,
			Severity: review.SeverityWarning,
			Category: review.CategoryRisk,
			Title:    title,
			Claim:    "claim",
			File:     "src/app.ts",
			Line:     3,
		},
	}
}

func TestStoreAddListRemoveAndModes(t *testing.T) {
	root := t.TempDir()
	store := NewStore(root)

	if _, err := store.Add("acme", "web", 1, "head1", entry("K1", "First")); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Add("acme", "web", 1, "head1", entry("K2", "Second")); err != nil {
		t.Fatal(err)
	}
	entries, err := store.List("acme", "web", 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 || entries[0].Key != "K1" || entries[1].Key != "K2" {
		t.Fatalf("entries = %+v, want ordered K1 then K2", entries)
	}
	if entries[0].HeadSHA != "head1" || entries[0].CheckedHead != "head1" || entries[0].InvalidatedHead != "" {
		t.Fatalf("entry head fields = %+v", entries[0])
	}

	path := filepath.Join(root, "acme", "web", "1.json")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o, want 600", info.Mode().Perm())
	}

	remaining, err := store.Remove("acme", "web", 1, "K1")
	if err != nil {
		t.Fatal(err)
	}
	if len(remaining) != 1 || remaining[0].Key != "K2" {
		t.Fatalf("remaining = %+v, want K2", remaining)
	}
	if _, err := store.Remove("acme", "web", 1, "K9"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing remove err = %v, want ErrNotFound", err)
	}
}

func TestStoreAddRefreshesByKeyAndClearsExpiration(t *testing.T) {
	store := NewStore(t.TempDir())
	if _, err := store.Add("acme", "web", 1, "head1", entry("K1", "First")); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Update("acme", "web", 1, func(entries []review.DismissedFinding) ([]review.DismissedFinding, error) {
		entries[0].InvalidatedHead = "head2"
		return entries, nil
	}); err != nil {
		t.Fatal(err)
	}
	refreshed := entry("K1", "Reworded")
	refreshed.Finding.Line = 9
	if _, err := store.Add("acme", "web", 1, "head3", refreshed); err != nil {
		t.Fatal(err)
	}
	entries, err := store.List("acme", "web", 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("entries = %d, want idempotent by key", len(entries))
	}
	got := entries[0]
	if got.InvalidatedHead != "" || got.HeadSHA != "head3" || got.CheckedHead != "head3" || got.Finding.Line != 9 || got.Finding.Title != "Reworded" {
		t.Fatalf("refreshed entry = %+v", got)
	}
}

func TestStoreRejectsInvalidIdentity(t *testing.T) {
	store := NewStore(t.TempDir())
	for _, tc := range []struct {
		owner, repo string
		number      int
	}{
		{"..", "web", 1},
		{"acme", "../web", 1},
		{"acme", "web", 0},
	} {
		if _, err := store.List(tc.owner, tc.repo, tc.number); err == nil {
			t.Fatalf("List(%q, %q, %d) succeeded, want error", tc.owner, tc.repo, tc.number)
		}
		if _, err := store.Add(tc.owner, tc.repo, tc.number, "head", entry("K1", "t")); err == nil {
			t.Fatalf("Add(%q, %q, %d) succeeded, want error", tc.owner, tc.repo, tc.number)
		}
	}
}
