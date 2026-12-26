package diff

import "testing"

func TestKinds(t *testing.T) {
	cases := []struct {
		path string
		want []string
	}{
		{"src/features/prs/DiffView.tsx", nil},
		{"src/features/prs/diffFile.test.ts", []string{KindTest}},
		{"backend/internal/diff/diff_test.go", []string{KindTest}},
		{"e2e/review.spec.ts", []string{KindTest}},
		{"docs/guide.md", []string{KindDocs}},
		{"README.md", []string{KindDocs}},
		{"bun.lock", []string{KindGenerated}},
		{"bun.lockb", []string{KindGenerated}},
		{"dist/app.min.js", []string{KindGenerated}},
		{"node_modules/pkg/index.js", []string{KindGenerated}},
		{"web/__snapshots__/row.snap", []string{KindTest}},
	}
	for _, tc := range cases {
		got := Kinds(tc.path)
		if len(got) != len(tc.want) {
			t.Fatalf("Kinds(%q) = %v, want %v", tc.path, got, tc.want)
		}
		for index := range got {
			if got[index] != tc.want[index] {
				t.Fatalf("Kinds(%q) = %v, want %v", tc.path, got, tc.want)
			}
		}
	}
}

func TestPrioritizeByChurnAndKind(t *testing.T) {
	files := []File{
		{Path: "src/big.go", Kinds: []string{}, Additions: 120, Deletions: 40},
		{Path: "src/tiny.go", Kinds: []string{}, Additions: 2, Deletions: 1},
		{Path: "README.md", Kinds: []string{KindDocs}, Additions: 120, Deletions: 40},
		{Path: "bun.lock", Kinds: []string{KindGenerated}, Additions: 120, Deletions: 40},
	}
	Prioritize(files)
	if files[0].Review.Score <= files[1].Review.Score {
		t.Fatalf("big score %d should beat tiny score %d", files[0].Review.Score, files[1].Review.Score)
	}
	if files[1].Review.Score >= 20 {
		t.Fatalf("tiny score = %d, want low band", files[1].Review.Score)
	}
	if files[2].Review.Score >= files[0].Review.Score {
		t.Fatalf("docs score %d should stay under source %d", files[2].Review.Score, files[0].Review.Score)
	}
	if files[3].Review.Score != 0 {
		t.Fatalf("generated file score = %d, want 0", files[3].Review.Score)
	}
}
