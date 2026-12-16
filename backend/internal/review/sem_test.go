package review

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func semFixture(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatalf("read fixture %s: %v", name, err)
	}
	return string(data)
}

func TestSemanticPathsFixture(t *testing.T) {
	covered := semanticPaths(semFixture(t, "sem.md"))
	if !covered["backend/internal/service/charge.go"] {
		t.Fatalf("nested path missing from coverage: %v", covered)
	}
	if covered["backend/internal/review/ignored.go"] {
		t.Fatal("a heading inside a fenced block was counted as covered")
	}
	if covered["deploy/values.yaml"] {
		t.Fatal("values.yaml is absent from the sem report but counted as covered")
	}
}

func TestSemanticPathsToleratesNoise(t *testing.T) {
	report := "# Report\n\n\n###   `src/nested/thing.go`  \n\ntext\n###\tnot-a-heading.go\n"
	covered := semanticPaths(report)
	if !covered["src/nested/thing.go"] {
		t.Fatalf("expected cleaned nested path, got %v", covered)
	}
	if len(covered) != 1 {
		t.Fatalf("coverage = %v, want one path", covered)
	}
}

func TestSemanticMissingBinary(t *testing.T) {
	// An empty PATH proves the missing-binary path without requiring the real
	// sem binary on the machine.
	t.Setenv("PATH", t.TempDir())
	if _, _, ok := Semantic(context.Background(), t.TempDir(), "aaa", "bbb"); ok {
		t.Fatal("Semantic reported ok without a sem binary")
	}
}

func TestSemanticEmptyInput(t *testing.T) {
	if _, _, ok := Semantic(context.Background(), "", "aaa", "bbb"); ok {
		t.Fatal("Semantic reported ok for an empty dir")
	}
}

func TestSemanticRunsFakeExecutable(t *testing.T) {
	fixture, err := filepath.Abs(filepath.Join("testdata", "sem.md"))
	if err != nil {
		t.Fatalf("abs fixture: %v", err)
	}
	bin := t.TempDir()
	script := fmt.Sprintf("#!/bin/sh\ncat %s\n", fixture)
	if err := os.WriteFile(filepath.Join(bin, "sem"), []byte(script), 0o755); err != nil {
		t.Fatalf("write fake sem: %v", err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	markdown, covered, ok := Semantic(context.Background(), t.TempDir(), "abc1234", "def5678")
	if !ok {
		t.Fatal("Semantic failed with a working fake sem")
	}
	if !strings.Contains(markdown, "charge.go") {
		t.Fatalf("markdown missing fixture content: %q", markdown)
	}
	if !covered["backend/internal/service/charge.go"] {
		t.Fatalf("coverage = %v", covered)
	}
}
