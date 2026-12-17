package contextstore

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAddListRemoveAndStableIDs(t *testing.T) {
	root := t.TempDir()
	store := NewStore(root)

	first, err := store.Add("acme", "web", 42, Input{Source: "linear", Title: "First", URL: "https://linear.app/acme/issue/ENG-1", Body: "Alpha"})
	if err != nil {
		t.Fatalf("Add first: %v", err)
	}
	second, err := store.Add("acme", "web", 42, Input{Source: "note", Title: "Second", Body: "Beta"})
	if err != nil {
		t.Fatalf("Add second: %v", err)
	}
	if first.ID != "C1" || second.ID != "C2" {
		t.Fatalf("ids = %q, %q", first.ID, second.ID)
	}
	if first.CreatedAt.IsZero() {
		t.Fatal("CreatedAt was not set")
	}
	path := filepath.Join(root, "acme", "web", "42.json")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o, want 0600", info.Mode().Perm())
	}

	remaining, err := store.Remove("acme", "web", 42, "C1")
	if err != nil {
		t.Fatalf("Remove: %v", err)
	}
	if len(remaining) != 1 || remaining[0].ID != "C2" {
		t.Fatalf("remaining = %+v", remaining)
	}
	third, err := store.Add("acme", "web", 42, Input{Source: "note", Title: "Third", Body: "Gamma"})
	if err != nil {
		t.Fatalf("Add third: %v", err)
	}
	if third.ID != "C3" {
		t.Fatalf("third id = %q, want C3", third.ID)
	}

	if _, err := store.Remove("acme", "web", 42, "C99"); err == nil {
		t.Fatal("removing unknown id succeeded")
	} else {
		var typed *Error
		if !errors.As(err, &typed) || typed.Code != CodeNotFound {
			t.Fatalf("unknown id error = %v", err)
		}
	}
}

func TestURLCharacterCap(t *testing.T) {
	store := NewStore(t.TempDir())
	// 320 runes but 620 bytes: allowed because the cap counts characters.
	valid := "https://example.com/" + strings.Repeat("é", 300)
	if _, err := store.Add("acme", "web", 1, Input{Source: "url", Title: "Long", URL: valid}); err != nil {
		t.Fatalf("Add multibyte URL under character cap: %v", err)
	}
	tooLong := "https://example.com/" + strings.Repeat("a", maxURLChars)
	_, err := store.Add("acme", "web", 1, Input{Source: "url", Title: "Too long", URL: tooLong})
	var typed *Error
	if !errors.As(err, &typed) || typed.Code != CodeInvalid {
		t.Fatalf("over-cap URL error = %v, want invalid_input", err)
	}
}

func TestValidationAndCaps(t *testing.T) {
	store := NewStore(t.TempDir())
	cases := []struct {
		name  string
		input Input
		code  string
	}{
		{name: "empty source", input: Input{Title: "T", Body: "b"}, code: CodeInvalid},
		{name: "long source", input: Input{Source: strings.Repeat("a", 41), Title: "T"}, code: CodeInvalid},
		{name: "empty title", input: Input{Source: "note", Body: "b"}, code: CodeInvalid},
		{name: "long title", input: Input{Source: "note", Title: strings.Repeat("a", 201)}, code: CodeInvalid},
		{name: "bad url scheme", input: Input{Source: "url", Title: "T", URL: "ftp://example.com/x"}, code: CodeInvalid},
		{name: "bad url", input: Input{Source: "url", Title: "T", URL: "not a url"}, code: CodeInvalid},
		{name: "body too large", input: Input{Source: "note", Title: "T", Body: strings.Repeat("a", MaxBodyBytes+1)}, code: CodeInvalid},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := store.Add("acme", "web", 1, tc.input)
			var typed *Error
			if !errors.As(err, &typed) || typed.Code != tc.code {
				t.Fatalf("error = %v, want code %s", err, tc.code)
			}
		})
	}

	for _, identity := range []struct {
		owner string
		repo  string
	}{
		{owner: ".", repo: "web"},
		{owner: "acme", repo: ".."},
		{owner: "..", repo: ".."},
	} {
		if _, err := store.Add(identity.owner, identity.repo, 4, Input{Source: "note", Title: "T", Body: "x"}); err == nil {
			t.Fatalf("Add accepted dot segment identity %q/%q", identity.owner, identity.repo)
		} else {
			var typed *Error
			if !errors.As(err, &typed) || typed.Code != CodeInvalid {
				t.Fatalf("dot segment error = %v, want invalid_input", err)
			}
		}
		if _, err := store.List(identity.owner, identity.repo, 4); err == nil {
			t.Fatalf("List accepted dot segment identity %q/%q", identity.owner, identity.repo)
		}
	}

	for i := 0; i < MaxEntries; i++ {
		if _, err := store.Add("acme", "web", 2, Input{Source: "note", Title: "T", Body: "x"}); err != nil {
			t.Fatalf("Add %d: %v", i, err)
		}
	}
	_, err := store.Add("acme", "web", 2, Input{Source: "note", Title: "T", Body: "x"})
	var typed *Error
	if !errors.As(err, &typed) || typed.Code != CodeCap {
		t.Fatalf("entry cap error = %v", err)
	}

	// Body cap across entries.
	for i := 0; i < 4; i++ {
		if _, err := store.Add("acme", "web", 3, Input{Source: "note", Title: "T", Body: strings.Repeat("x", MaxBodyBytes)}); err != nil {
			t.Fatalf("Add body %d: %v", i, err)
		}
	}
	_, err = store.Add("acme", "web", 3, Input{Source: "note", Title: "T", Body: "x"})
	if !errors.As(err, &typed) || typed.Code != CodeCap {
		t.Fatalf("body cap error = %v", err)
	}
}
