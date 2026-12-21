package prdependencies

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func ref(owner, repo string, number int) Ref {
	return Ref{Owner: owner, Repo: repo, Number: number}
}

func storeErrorCode(t *testing.T, err error) string {
	t.Helper()
	var typed *Error
	if !errors.As(err, &typed) {
		t.Fatalf("error = %v, want typed store error", err)
	}
	return typed.Code
}

func TestAddListRemoveDeduplicatesAndNormalizes(t *testing.T) {
	root := t.TempDir()
	store := NewStore(root)

	edge, created, err := store.Add(
		ref("Acme", "Web", 214),
		ref("ACME", "API", 128),
		Input{Rationale: " API progress fields must land first. ", Source: "note"},
	)
	if err != nil {
		t.Fatalf("Add: %v", err)
	}
	if !created {
		t.Fatal("first Add was not created")
	}
	if edge.Downstream.Owner != "acme" || edge.Upstream.Repo != "api" {
		t.Fatalf("edge was not normalized: %+v", edge)
	}
	if edge.Rationale != "API progress fields must land first." || edge.Source != "note" {
		t.Fatalf("edge input = %+v", edge)
	}

	duplicate, created, err := store.Add(
		ref("acme", "web", 214),
		ref("acme", "api", 128),
		Input{Rationale: "Changed rationale is ignored"},
	)
	if err != nil {
		t.Fatalf("duplicate Add: %v", err)
	}
	if created {
		t.Fatal("duplicate Add reported created")
	}
	if duplicate.Rationale != edge.Rationale || !duplicate.CreatedAt.Equal(edge.CreatedAt) {
		t.Fatalf("duplicate = %+v, want existing %+v", duplicate, edge)
	}

	list, err := store.List("ACME", "WEB", 214)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(list) != 1 || list[0].Upstream.Number != 128 {
		t.Fatalf("List = %+v", list)
	}
	path := filepath.Join(root, "dependencies.json")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o, want 0600", info.Mode().Perm())
	}

	if err := store.Remove(ref("acme", "web", 214), ref("acme", "api", 128)); err != nil {
		t.Fatalf("Remove: %v", err)
	}
	empty, err := store.List("acme", "web", 214)
	if err != nil {
		t.Fatalf("List after remove: %v", err)
	}
	if len(empty) != 0 {
		t.Fatalf("List after remove = %+v", empty)
	}
	if err := store.Remove(ref("acme", "web", 214), ref("acme", "api", 128)); storeErrorCode(t, err) != CodeNotFound {
		t.Fatalf("second remove error = %v, want %s", err, CodeNotFound)
	}
}

func TestRejectsReciprocalAndTransitiveCycles(t *testing.T) {
	store := NewStore(t.TempDir())
	a, b, c := ref("acme", "api", 1), ref("acme", "web", 2), ref("acme", "worker", 3)

	if _, _, err := store.Add(a, b, Input{}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := store.Add(b, a, Input{}); storeErrorCode(t, err) != CodeCycle {
		t.Fatalf("reciprocal error = %v, want cycle", err)
	}
	if _, _, err := store.Add(a, a, Input{}); storeErrorCode(t, err) != CodeCycle {
		t.Fatalf("self error = %v, want cycle", err)
	}
	if _, _, err := store.Add(b, c, Input{}); err != nil {
		t.Fatal(err)
	}
	// a -> b -> c, so adding c -> a closes a transitive cycle.
	if _, _, err := store.Add(c, a, Input{}); storeErrorCode(t, err) != CodeCycle {
		t.Fatalf("transitive error = %v, want cycle", err)
	}
	// The reverse direction remains acyclic: c depends on a already reaches b? No:
	// adding c -> a is the cycle; adding a -> c is implied and rejected above.
	all, err := store.All()
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 2 {
		t.Fatalf("edges = %+v, want only the two accepted links", all)
	}
}

func TestConcurrentWritesDoNotLoseEdges(t *testing.T) {
	store := NewStore(t.TempDir())
	down := ref("acme", "web", 10)
	var wg sync.WaitGroup
	errs := make(chan error, MaxPerPR)
	for i := 1; i <= MaxPerPR; i++ {
		wg.Add(1)
		go func(number int) {
			defer wg.Done()
			_, _, err := store.Add(down, ref("acme", "api", number), Input{})
			errs <- err
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent Add: %v", err)
		}
	}
	list, err := store.List("acme", "web", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != MaxPerPR {
		t.Fatalf("edges = %d, want %d", len(list), MaxPerPR)
	}
}

func TestFanOutCapValidationAndCorruptStorage(t *testing.T) {
	root := t.TempDir()
	store := NewStore(root)
	down := ref("acme", "docs", 50)
	for i := 1; i <= MaxPerPR; i++ {
		if _, _, err := store.Add(down, ref("acme", "api", i), Input{}); err != nil {
			t.Fatalf("Add %d: %v", i, err)
		}
	}
	if _, _, err := store.Add(down, ref("acme", "api", MaxPerPR+1), Input{}); storeErrorCode(t, err) != CodeCap {
		t.Fatalf("cap error = %v, want %s", err, CodeCap)
	}

	for _, tc := range []struct {
		name string
		down Ref
		up   Ref
		in   Input
		code string
	}{
		{name: "bad downstream", down: ref("..", "web", 1), up: ref("acme", "api", 2), code: CodeInvalid},
		{name: "zero number", down: ref("acme", "web", 0), up: ref("acme", "api", 2), code: CodeInvalid},
		{name: "long rationale", down: down, up: ref("acme", "worker", 2), in: Input{Rationale: strings.Repeat("x", MaxRationaleRunes+1)}, code: CodeInvalid},
		{name: "long source", down: down, up: ref("acme", "worker", 2), in: Input{Source: strings.Repeat("x", MaxSourceRunes+1)}, code: CodeInvalid},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, _, err := store.Add(tc.down, tc.up, tc.in); storeErrorCode(t, err) != tc.code {
				t.Fatalf("error = %v, want %s", err, tc.code)
			}
		})
	}

	if err := os.WriteFile(filepath.Join(root, "dependencies.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.List("acme", "docs", 50); err == nil {
		t.Fatal("List accepted corrupt storage")
	}
	if _, _, err := store.Add(ref("acme", "web", 1), ref("acme", "api", 2), Input{}); err == nil {
		t.Fatal("Add accepted corrupt storage")
	}
}
