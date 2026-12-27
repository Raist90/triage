package actions

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/review"
)

func sampleArtifact() Artifact {
	return Artifact{
		ActionID:  ActionReview,
		Model:     "model-a",
		SHA:       "aaaaaaa",
		CreatedAt: time.Now().UTC(),
		Origin:    "mcp",
		Signature: "Banana",
	}
}

func TestArtifactStore(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	artifact := sampleArtifact()
	if err := store.Put("owner", "name", 5, artifact); err != nil {
		t.Fatalf("Put: %v", err)
	}

	got, ok := store.Get("owner", "name", 5, "aaaaaaa", ActionReview)
	if !ok {
		t.Fatal("Get missed stored artifact")
	}
	if got.Origin != "mcp" || got.Signature != "Banana" {
		t.Fatalf("artifact = %+v", got)
	}
	if _, ok := store.Get("owner", "name", 5, "bbbbbbb", ActionReview); ok {
		t.Fatal("different SHA must not resolve")
	}
	if _, ok := store.Get("owner", "name", 5, "aaaaaaa", "../review"); ok {
		t.Fatal("path traversal action id must not resolve")
	}
	invalid := artifact
	invalid.ActionID = "../review"
	if err := store.Put("owner", "name", 5, invalid); err == nil {
		t.Fatal("Put accepted a path traversal action id")
	}
	path := filepath.Join(dir, "owner", "name", "5", "aaaaaaa", "review.json")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %v, want 0600", info.Mode().Perm())
	}
	data, _ := os.ReadFile(path)
	if !json.Valid(data) {
		t.Fatal("artifact is not valid JSON")
	}
}

func TestArtifactStoreLatestAndDeleteAction(t *testing.T) {
	store := NewStore(t.TempDir())
	older := sampleArtifact()
	older.SHA = "aaaaaaa"
	older.CreatedAt = time.Now().UTC().Add(-time.Hour)
	newer := sampleArtifact()
	newer.SHA = "bbbbbbb"
	if err := store.Put("owner", "name", 5, older); err != nil {
		t.Fatal(err)
	}
	if err := store.Put("owner", "name", 5, newer); err != nil {
		t.Fatal(err)
	}
	if err := store.Put("owner", "name", 5, Artifact{ActionID: ActionExplain, SHA: "bbbbbbb", CreatedAt: time.Now().UTC()}); err != nil {
		t.Fatal(err)
	}

	latest, ok := store.Latest("owner", "name", 5, ActionReview)
	if !ok || latest.SHA != "bbbbbbb" {
		t.Fatalf("latest = %+v, ok = %v", latest, ok)
	}
	removed, err := store.DeleteAction("owner", "name", 5, ActionReview)
	if err != nil {
		t.Fatalf("DeleteAction: %v", err)
	}
	if removed != 2 {
		t.Fatalf("removed = %d, want 2", removed)
	}
	if _, ok := store.Latest("owner", "name", 5, ActionReview); ok {
		t.Fatal("review artifact survived DeleteAction")
	}
	if _, ok := store.Latest("owner", "name", 5, ActionExplain); !ok {
		t.Fatal("DeleteAction removed an explain artifact")
	}
}

func TestArtifactStoreResolve(t *testing.T) {
	store := NewStore(t.TempDir())
	if _, stale, found := store.Resolve("owner", "name", 5, "aaaaaaa", ActionReview); found || stale {
		t.Fatalf("empty resolve = found %v stale %v", found, stale)
	}
	older := sampleArtifact()
	older.SHA = "aaaaaaa"
	older.CreatedAt = time.Now().UTC().Add(-time.Hour)
	current := sampleArtifact()
	current.SHA = "bbbbbbb"
	for _, artifact := range []Artifact{older, current} {
		if err := store.Put("owner", "name", 5, artifact); err != nil {
			t.Fatal(err)
		}
	}
	got, stale, found := store.Resolve("owner", "name", 5, "bbbbbbb", ActionReview)
	if !found || stale || got.SHA != "bbbbbbb" {
		t.Fatalf("current resolve = %+v stale %v found %v", got, stale, found)
	}
	got, stale, found = store.Resolve("owner", "name", 5, "ccccccc", ActionReview)
	if !found || !stale || got.SHA != "bbbbbbb" {
		t.Fatalf("stale resolve = %+v stale %v found %v", got, stale, found)
	}
	got, stale, found = store.Resolve("owner", "name", 5, "", ActionReview)
	if !found || stale || got.SHA != "bbbbbbb" {
		t.Fatalf("unknown-head resolve = %+v stale %v found %v", got, stale, found)
	}
}

func TestArtifactStoreClear(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "artifacts")
	sibling := filepath.Join(base, "sibling")
	if err := os.MkdirAll(sibling, 0o700); err != nil {
		t.Fatal(err)
	}
	siblingFile := filepath.Join(sibling, "keep.txt")
	if err := os.WriteFile(siblingFile, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}

	store := NewStore(root)
	if err := store.Put("owner", "name", 5, sampleArtifact()); err != nil {
		t.Fatal(err)
	}
	if err := store.Put("owner", "name", 5, Artifact{ActionID: ActionExplain, SHA: "bbbbbbb", CreatedAt: time.Now().UTC()}); err != nil {
		t.Fatal(err)
	}
	cleared, err := store.Clear()
	if err != nil {
		t.Fatalf("Clear: %v", err)
	}
	if cleared != 2 {
		t.Fatalf("cleared = %d, want 2", cleared)
	}
	if _, err := os.Stat(root); !os.IsNotExist(err) {
		t.Fatalf("artifact root still exists: %v", err)
	}
	if _, err := os.Stat(siblingFile); err != nil {
		t.Fatalf("Clear touched a sibling directory: %v", err)
	}

	cleared, err = store.Clear()
	if err != nil {
		t.Fatalf("Clear missing root: %v", err)
	}
	if cleared != 0 {
		t.Fatalf("cleared missing root = %d, want 0", cleared)
	}
}

func TestArtifactStoreUpdate(t *testing.T) {
	store := NewStore(t.TempDir())
	artifact := sampleArtifact()
	artifact.SHA = "aaaaaaa"
	if err := store.Put("owner", "name", 5, artifact); err != nil {
		t.Fatal(err)
	}
	updated, err := store.Update("owner", "name", 5, "aaaaaaa", ActionReview, func(candidate *Artifact) error {
		candidate.Markdown = "changed"
		return nil
	})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if updated.Markdown != "changed" {
		t.Fatalf("markdown = %q", updated.Markdown)
	}
	if _, err := store.Update("owner", "name", 5, "bbbbbbb", ActionReview, func(*Artifact) error { return nil }); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing artifact err = %v, want ErrNotFound", err)
	}
	if _, err := store.Update("owner", "name", 5, "aaaaaaa", ActionReview, func(*Artifact) error { return errors.New("no") }); err == nil {
		t.Fatal("mutate error was swallowed")
	}
}

func TestArtifactStoreNormalizesLegacyRiskCategoryOnRead(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	path := filepath.Join(dir, "owner", "name", "5", "aaaaaaa", "review.json")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	legacy := `{
		"action": "review", "sha": "aaaaaaa", "createdAt": "2026-06-15T12:00:00Z",
		"review": {"verdict": {"safeToMerge": true}, "findings": [
			{"id": "F1", "severity": "warning", "category": "risk", "title": "t", "claim": "c", "file": "a.go", "line": 1, "anchored": true}
		]}
	}`
	if err := os.WriteFile(path, []byte(legacy), 0o600); err != nil {
		t.Fatal(err)
	}
	got, ok := store.Get("owner", "name", 5, "aaaaaaa", ActionReview)
	if !ok || got.Review == nil || len(got.Review.Findings) != 1 {
		t.Fatalf("got = %+v ok = %v", got, ok)
	}
	if got.Review.Findings[0].Category != review.CategoryCorrectness {
		t.Fatalf("category = %q, want correctness", got.Review.Findings[0].Category)
	}
	data, _ := os.ReadFile(path)
	if !strings.Contains(string(data), `"category": "risk"`) {
		t.Fatal("read rewrote the stored artifact file")
	}
}
