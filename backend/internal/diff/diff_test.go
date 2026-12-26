package diff

import "testing"

func TestParseSplitsFiles(t *testing.T) {
	patch := []byte(`diff --git a/main.go b/main.go
index 1111111..2222222 100644
--- a/main.go
+++ b/main.go
@@ -1,2 +1,3 @@
 package main
+// new
 func main() {}
diff --git a/old.txt b/new.txt
similarity index 100%
rename from old.txt
rename to new.txt
diff --git a/empty.txt b/empty.txt
new file mode 100644
--- /dev/null
+++ b/empty.txt
`)

	files := Parse(patch)
	if len(files) != 3 {
		t.Fatalf("got %d files, want 3", len(files))
	}

	if files[0].Path != "main.go" || files[0].Status != "modified" {
		t.Errorf("first file = %+v", files[0])
	}
	if files[0].Additions != 1 || files[0].Deletions != 0 {
		t.Errorf("first file counts = +%d -%d", files[0].Additions, files[0].Deletions)
	}

	if files[1].Path != "new.txt" || files[1].OldPath != "old.txt" || files[1].Status != "renamed" {
		t.Errorf("second file = %+v", files[1])
	}

	if files[2].Path != "empty.txt" || files[2].Status != "added" {
		t.Errorf("third file = %+v", files[2])
	}
}

func TestParseContentThatLooksLikeHeaders(t *testing.T) {
	patch := []byte(`diff --git a/file.txt b/file.txt
--- a/file.txt
+++ b/file.txt
@@ -1,1 +1,1 @@
--- removed content
+++ added content
`)

	files := Parse(patch)
	if len(files) != 1 {
		t.Fatalf("got %d files, want 1", len(files))
	}
	if files[0].Additions != 1 || files[0].Deletions != 1 {
		t.Errorf("counts = +%d -%d, want +1 -1", files[0].Additions, files[0].Deletions)
	}
}

func TestParseEmpty(t *testing.T) {
	if files := Parse(nil); len(files) != 0 {
		t.Fatalf("got %d files, want 0", len(files))
	}
}

func TestCleanPath(t *testing.T) {
	cases := map[string]string{
		"a/main.go":     "main.go",
		"b/main.go":     "main.go",
		"/dev/null":     "",
		`"a/sp ace.go"`: "sp ace.go",
		"a/main.go\t":   "main.go",
	}
	for input, want := range cases {
		if got := cleanPath(input); got != want {
			t.Errorf("cleanPath(%q) = %q, want %q", input, got, want)
		}
	}
}
