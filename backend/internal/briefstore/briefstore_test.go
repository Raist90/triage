package briefstore

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestWriteManifestModesAndStaleHeadCleanup(t *testing.T) {
	root := t.TempDir()
	store := New(root)
	sha1 := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	sha2 := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	files := []File{
		{Name: "instructions", Filename: "instructions.md", Body: "line one\nline two\nline three\n"},
		{Name: "context", Filename: "context.md", Body: "context\n"},
	}
	dir, sections, err := store.Write("acme", "web", 1, sha1, files)
	if err != nil {
		t.Fatalf("Write: %v", err)
	}
	if len(sections) != 2 || sections[0].Name != "instructions" || sections[0].Lines != 3 || sections[0].Bytes != len(files[0].Body) {
		t.Fatalf("sections = %+v", sections)
	}
	if info, err := os.Stat(dir); err != nil || info.Mode().Perm() != dirMode {
		t.Fatalf("dir mode = %v, want %o", info.Mode().Perm(), dirMode)
	}
	for _, sec := range sections {
		info, err := os.Stat(sec.Path)
		if err != nil {
			t.Fatalf("stat %s: %v", sec.Path, err)
		}
		if info.Mode().Perm() != fileMode {
			t.Fatalf("%s mode = %o, want %o", sec.Path, info.Mode().Perm(), fileMode)
		}
	}

	// Writing the same PR for a new head removes the old head directory.
	oldDir := dir
	_, _, err = store.Write("acme", "web", 1, sha2, []File{{Name: "instructions", Filename: "instructions.md", Body: "new\n"}})
	if err != nil {
		t.Fatalf("Write new head: %v", err)
	}
	if _, err := os.Stat(oldDir); !os.IsNotExist(err) {
		t.Fatalf("old head directory survived: %v", err)
	}
	result, err := store.ReadSection("acme", "web", 1, "instructions", 0, 120)
	if err != nil {
		t.Fatalf("ReadSection: %v", err)
	}
	if result.Text != "new" || result.TotalLines != 1 || result.More {
		t.Fatalf("result = %+v", result)
	}
}

func TestReadSectionSlicesAndCaps(t *testing.T) {
	store := New(t.TempDir())
	sha := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	longLine := strings.Repeat("x", MaxReadBytes+500)
	_, _, err := store.Write("acme", "web", 1, sha, []File{
		{Name: "instructions", Filename: "instructions.md", Body: "a\nb\nc\nd\n"},
		{Name: "uncovered", Filename: "uncovered.diff", Body: longLine + "\nsecond\n"},
	})
	if err != nil {
		t.Fatalf("Write: %v", err)
	}

	slice, err := store.ReadSection("acme", "web", 1, "instructions", 2, 2)
	if err != nil {
		t.Fatalf("ReadSection: %v", err)
	}
	if slice.Text != "b\nc" || slice.Offset != 2 || slice.Limit != 2 || slice.TotalLines != 4 || slice.ReturnedLines != 2 || !slice.More || slice.NextOffset != 6 {
		t.Fatalf("slice = %+v", slice)
	}
	last, err := store.ReadSection("acme", "web", 1, "instructions", 6, 2)
	if err != nil || last.Text != "d" || last.More || last.NextOffset != 8 {
		t.Fatalf("last slice = %+v err=%v", last, err)
	}

	capped, err := store.ReadSection("acme", "web", 1, "uncovered", 0, 120)
	if err != nil {
		t.Fatalf("ReadSection cap: %v", err)
	}
	if capped.Bytes > MaxReadBytes || !capped.More || capped.NextOffset != capped.Bytes || capped.ReturnedLines != 1 {
		t.Fatalf("capped = %+v", capped)
	}
	tail, err := store.ReadSection("acme", "web", 1, "uncovered", capped.NextOffset, 120)
	if err != nil {
		t.Fatalf("ReadSection tail: %v", err)
	}
	if tail.More || tail.Text != longLine[MaxReadBytes:]+"\nsecond" {
		t.Fatalf("tail bytes=%d more=%v text=%q", tail.Bytes, tail.More, tail.Text)
	}
	if capped.Text+tail.Text != longLine+"\nsecond" {
		t.Fatalf("continued read lost or duplicated bytes")
	}

	if _, err := store.ReadSection("acme", "web", 1, "../instructions", 0, 120); err == nil {
		t.Fatal("expected section allowlist rejection")
	} else {
		var storeErr *Error
		if !errors.As(err, &storeErr) || storeErr.Code != CodeInvalid {
			t.Fatalf("err = %v, want invalid_input", err)
		}
	}
	if _, err := store.ReadSection("acme", "web", 1, "instructions", -1, 120); err == nil {
		t.Fatal("expected negative offset rejection")
	}
	if _, err := store.ReadSection("acme", "web", 1, "instructions", 0, MaxReadLines+1); err == nil {
		t.Fatal("expected limit rejection")
	}
}

func TestReadSectionKeepsUTF8Boundaries(t *testing.T) {
	store := New(t.TempDir())
	sha := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	body := strings.Repeat("x", MaxReadBytes-1) + "é\nsecond"
	_, _, err := store.Write("acme", "web", 1, sha, []File{
		{Name: "instructions", Filename: "instructions.md", Body: body},
	})
	if err != nil {
		t.Fatalf("Write: %v", err)
	}
	first, err := store.ReadSection("acme", "web", 1, "instructions", 0, 120)
	if err != nil {
		t.Fatalf("ReadSection: %v", err)
	}
	if !first.More || first.NextOffset != MaxReadBytes-1 || first.Text != strings.Repeat("x", MaxReadBytes-1) {
		t.Fatalf("first read: bytes=%d next=%d more=%v", first.Bytes, first.NextOffset, first.More)
	}
	if !utf8.ValidString(first.Text) {
		t.Fatalf("first response is not valid UTF-8")
	}
	rest, err := store.ReadSection("acme", "web", 1, "instructions", first.NextOffset, 120)
	if err != nil {
		t.Fatalf("ReadSection rest: %v", err)
	}
	if rest.More || !utf8.ValidString(rest.Text) || first.Text+rest.Text != body {
		t.Fatalf("rest = %q (more=%v), want remainder of body", rest.Text, rest.More)
	}
}

func TestReadSectionAlignsOffsetToRuneBoundary(t *testing.T) {
	store := New(t.TempDir())
	sha := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	body := "aébc\n"
	_, _, err := store.Write("acme", "web", 1, sha, []File{
		{Name: "instructions", Filename: "instructions.md", Body: body},
	})
	if err != nil {
		t.Fatalf("Write: %v", err)
	}
	// Byte 2 is a continuation byte of "é", which spans bytes 1 and 2.
	result, err := store.ReadSection("acme", "web", 1, "instructions", 2, 120)
	if err != nil {
		t.Fatalf("ReadSection: %v", err)
	}
	if !utf8.ValidString(result.Text) {
		t.Fatalf("response is not valid UTF-8: %q", result.Text)
	}
	if result.Offset != 3 || result.Text != "bc" {
		t.Fatalf("result = %+v, want offset 3 and text %q", result, "bc")
	}
}

func TestPathChecksRemoveAndClear(t *testing.T) {
	store := New(t.TempDir())
	sha := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	files := []File{{Name: "instructions", Filename: "instructions.md", Body: "hello\n"}}
	if _, _, err := store.Write("../evil", "web", 1, sha, files); err == nil {
		t.Fatal("expected traversal owner rejection")
	}
	if _, _, err := store.Write(".", "web", 1, sha, files); err == nil {
		t.Fatal("expected dot owner rejection")
	}
	if _, _, err := store.Write("acme", "..", 1, sha, files); err == nil {
		t.Fatal("expected dotdot repo rejection")
	}
	if _, _, err := store.Write("acme", "web", 1, "../escape", files); err == nil {
		t.Fatal("expected bad sha rejection")
	}
	if _, _, err := store.Write("acme", "web", 1, sha, []File{{Name: "instructions", Filename: "../escape.md", Body: "x"}}); err == nil {
		t.Fatal("expected traversal filename rejection")
	}
	if _, _, err := store.Write("acme", "web", 1, sha, files); err != nil {
		t.Fatalf("Write: %v", err)
	}
	if _, err := store.ReadSection("acme", "web", 2, "instructions", 0, 10); err == nil {
		t.Fatal("expected missing brief not found")
	} else {
		var storeErr *Error
		if !errors.As(err, &storeErr) || storeErr.Code != CodeNotFound {
			t.Fatalf("err = %v, want not_found", err)
		}
	}
	if err := store.RemovePR("acme", "web", 1); err != nil {
		t.Fatalf("RemovePR: %v", err)
	}
	if _, err := store.ReadSection("acme", "web", 1, "instructions", 0, 10); err == nil {
		t.Fatal("brief survived RemovePR")
	}

	if _, _, err := store.Write("acme", "web", 1, sha, files); err != nil {
		t.Fatalf("Write: %v", err)
	}
	if _, _, err := store.Write("acme", "web", 2, sha, files); err != nil {
		t.Fatalf("Write second PR: %v", err)
	}
	removed, err := store.Prune()
	if err != nil {
		t.Fatalf("Prune: %v", err)
	}
	if removed != 2 {
		t.Fatalf("removed = %d, want 2", removed)
	}
	if _, err := os.Stat(filepath.Join(rootPath(store), "acme")); !os.IsNotExist(err) {
		t.Fatalf("brief root survived prune: %v", err)
	}
}

func rootPath(store *Store) string {
	return store.root
}
