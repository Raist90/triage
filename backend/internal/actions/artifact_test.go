package actions

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func sampleArtifact() Artifact {
	return Artifact{
		ActionID:  "review",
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

	got, ok := store.Get("owner", "name", 5, "aaaaaaa", "review")
	if !ok {
		t.Fatal("Get missed stored artifact")
	}
	if got.Origin != "mcp" || got.Signature != "Banana" {
		t.Fatalf("artifact = %+v", got)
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
	if err := store.Put("owner", "name", 5, Artifact{ActionID: "explain", SHA: "bbbbbbb", CreatedAt: time.Now().UTC()}); err != nil {
		t.Fatal(err)
	}

	latest, ok := store.Latest("owner", "name", 5, "review")
	if !ok || latest.SHA != "bbbbbbb" {
		t.Fatalf("latest = %+v, ok = %v", latest, ok)
	}
	removed, err := store.DeleteAction("owner", "name", 5, "review")
	if err != nil {
		t.Fatalf("DeleteAction: %v", err)
	}
	if removed != 2 {
		t.Fatalf("removed = %d, want 2", removed)
	}
	if _, ok := store.Latest("owner", "name", 5, "review"); ok {
		t.Fatal("review artifact survived DeleteAction")
	}
	if _, ok := store.Latest("owner", "name", 5, "explain"); !ok {
		t.Fatal("DeleteAction removed an explain artifact")
	}
}

func TestArtifactStoreUpdate(t *testing.T) {
	store := NewStore(t.TempDir())
	artifact := sampleArtifact()
	artifact.SHA = "aaaaaaa"
	if err := store.Put("owner", "name", 5, artifact); err != nil {
		t.Fatal(err)
	}
	updated, err := store.Update("owner", "name", 5, "aaaaaaa", "review", func(candidate *Artifact) error {
		candidate.Markdown = "changed"
		return nil
	})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if updated.Markdown != "changed" {
		t.Fatalf("markdown = %q", updated.Markdown)
	}
	if _, err := store.Update("owner", "name", 5, "bbbbbbb", "review", func(*Artifact) error { return nil }); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing artifact err = %v, want ErrNotFound", err)
	}
	if _, err := store.Update("owner", "name", 5, "aaaaaaa", "review", func(*Artifact) error { return errors.New("no") }); err == nil {
		t.Fatal("mutate error was swallowed")
	}
}
