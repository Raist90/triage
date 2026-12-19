package checkpoint

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestCheckpointPersistenceAndIdentity(t *testing.T) {
	root := t.TempDir()
	store := New(root)
	key := Key{Owner: "Acme", Repo: "Web", Viewer: "Viewer", Number: 1}
	saved := Checkpoint{Revision: Revision{HeadSHA: strings.Repeat("a", 40), BaseBranch: "main"}, ReviewedAt: time.Now().UTC()}
	if absent, err := store.Get(key); absent != nil || err != nil {
		t.Fatalf("before save: %+v, %v", absent, err)
	}
	if err := store.Put(key, saved); err != nil {
		t.Fatal(err)
	}
	reopened := New(root)
	normalized := Key{Owner: "acme", Repo: "web", Viewer: "viewer", Number: 1}
	got, err := reopened.Get(normalized)
	if err != nil || got == nil || got.Revision != saved.Revision || !got.ReviewedAt.Equal(saved.ReviewedAt) {
		t.Fatalf("reopened checkpoint: %+v, %v", got, err)
	}
	if absent, err := reopened.Get(Key{Owner: "acme", Repo: "web", Viewer: "other", Number: 1}); absent != nil || err != nil {
		t.Fatalf("another account's checkpoint: %+v, %v", absent, err)
	}
	path, _ := reopened.path(normalized)
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0600 {
		t.Fatalf("file mode: %v", info.Mode().Perm())
	}
	if err := os.WriteFile(path, []byte(`{"headSHA":"not a sha"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := reopened.Get(normalized); err == nil {
		t.Fatal("corrupt checkpoint accepted")
	}
}
