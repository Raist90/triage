package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/Raist90/triage/backend/internal/github"
)

func TestPRDiffRejectsRetargetDuringFetch(t *testing.T) {
	var diffRequests atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			if diffRequests.Add(1) == 1 {
				fmt.Fprint(w, "unverified diff")
				return
			}
			fmt.Fprint(w, "verified diff")
			return
		}
		branch := "main"
		if diffRequests.Load() > 0 {
			branch = "release"
		}
		fmt.Fprintf(w, `{"data":{"repository":{"pullRequest":{"number":1,"headRefOid":%q,"baseRefOid":%q,"baseRefName":%q}}}}`,
			testHeadSHA, testBaseSHA, branch)
	}))
	defer provider.Close()

	client := github.NewClientWithBaseURL("test", provider.URL+"/graphql", provider.URL)
	server := NewServer(config.Default(), cache.New(t.TempDir()), client, nil, nil, nil, nil, nil, testToken, nil)
	handler := server.Handler()
	const route = "/pr/Acme/Web/1/diff"
	if got := serve(handler, http.MethodGet, route, ""); got.Code != http.StatusConflict {
		t.Fatalf("retarget during diff fetch: %d %s", got.Code, got.Body)
	}
	for range 2 {
		if got := serve(handler, http.MethodGet, route, ""); got.Code != http.StatusOK || !strings.Contains(got.Body.String(), `"baseBranch":"release"`) {
			t.Fatalf("verified revision: %d %s", got.Code, got.Body)
		}
	}
	if got := diffRequests.Load(); got != 2 {
		t.Fatalf("diff downloads = %d, want 2", got)
	}
}

func TestPRDiffSemanticOptIn(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	marker := filepath.Join(dir, "called")
	t.Setenv("SEM_MARKER", marker)
	script := `#!/bin/sh
printf ran > "$SEM_MARKER"
printf '%s' '{"summary":{"modified":1,"total":1},"changes":[{"filePath":"test.go","entityType":"function","entityName":"run","changeType":"modified","startLine":1,"endLine":1,"oldStartLine":1,"oldEndLine":1,"structuralChange":true}]}'
`
	const prDiff = "diff --git a/test.go b/test.go\n--- a/test.go\n+++ b/test.go\n@@ -1 +1 @@\n-old\n+new\n"
	if err := os.WriteFile(filepath.Join(dir, "sem"), []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	var diffRequests atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			diffRequests.Add(1)
			fmt.Fprint(w, prDiff)
			return
		}
		fmt.Fprintf(w, `{"data":{"repository":{"pullRequest":{"number":1,"headRefOid":%q,"baseRefOid":%q,"baseRefName":"main"}}}}`,
			testHeadSHA, testBaseSHA)
	}))
	defer provider.Close()

	client := github.NewClientWithBaseURL("test", provider.URL+"/graphql", provider.URL)
	server := NewServer(config.Default(), cache.New(t.TempDir()), client, nil, nil, nil, nil, nil, testToken, nil)
	handler := server.Handler()
	const route = "/pr/Acme/Web/1/diff"
	got := serve(handler, http.MethodGet, route, "")
	if got.Code != http.StatusOK || !strings.Contains(got.Body.String(), `"semanticAvailable":false`) ||
		strings.Contains(got.Body.String(), `"semanticSummary"`) {
		t.Fatalf("default diff: %d %s", got.Code, got.Body)
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("sem should not run by default, marker stat: %v", err)
	}
	got = serve(handler, http.MethodGet, route+"?semantic=true", "")
	if got.Code != http.StatusOK || !strings.Contains(got.Body.String(), `"semanticAvailable":true`) ||
		!strings.Contains(got.Body.String(), `"semanticSummary":`) ||
		!strings.Contains(got.Body.String(), `"entityName":"run"`) ||
		!strings.Contains(got.Body.String(), `"changeType":"modified"`) {
		t.Fatalf("opted-in diff: %d %s", got.Code, got.Body)
	}
	if ran, err := os.ReadFile(marker); err != nil || string(ran) != "ran" {
		t.Fatalf("sem marker after opt-in = %q, err = %v", ran, err)
	}
	if got := diffRequests.Load(); got != 1 {
		t.Fatalf("diff downloads = %d, want 1", got)
	}
}

func TestPRDiffSemanticOptInFallsBackWhenUnavailable(t *testing.T) {
	const prDiff = "diff --git a/test.go b/test.go\n--- a/test.go\n+++ b/test.go\n@@ -1 +1 @@\n-old\n+new\n"
	cases := []struct {
		name  string
		setup func(t *testing.T) (path, marker string)
	}{
		{
			name: "missing sem",
			setup: func(t *testing.T) (string, string) {
				return t.TempDir(), ""
			},
		},
		{
			name: "failing sem",
			setup: func(t *testing.T) (string, string) {
				dir := t.TempDir()
				marker := filepath.Join(dir, "called")
				script := "#!/bin/sh\nprintf ran > \"$SEM_MARKER\"\nexit 1\n"
				if err := os.WriteFile(filepath.Join(dir, "sem"), []byte(script), 0700); err != nil {
					t.Fatal(err)
				}
				return dir, marker
			},
		},
		{
			name: "malformed sem output",
			setup: func(t *testing.T) (string, string) {
				dir := t.TempDir()
				marker := filepath.Join(dir, "called")
				script := "#!/bin/sh\nprintf ran > \"$SEM_MARKER\"\nprintf '%s' '{\"summary\":'\n"
				if err := os.WriteFile(filepath.Join(dir, "sem"), []byte(script), 0700); err != nil {
					t.Fatal(err)
				}
				return dir, marker
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path, marker := tc.setup(t)
			t.Setenv("PATH", path)
			if marker != "" {
				t.Setenv("SEM_MARKER", marker)
			}
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodGet {
					fmt.Fprint(w, prDiff)
					return
				}
				fmt.Fprintf(w, `{"data":{"repository":{"pullRequest":{"number":1,"headRefOid":%q,"baseRefOid":%q,"baseRefName":"main"}}}}`,
					testHeadSHA, testBaseSHA)
			}))
			defer provider.Close()

			client := github.NewClientWithBaseURL("test", provider.URL+"/graphql", provider.URL)
			server := NewServer(config.Default(), cache.New(t.TempDir()), client, nil, nil, nil, nil, nil, testToken, nil)
			handler := server.Handler()
			got := serve(handler, http.MethodGet, "/pr/Acme/Web/1/diff?semantic=true", "")
			if got.Code != http.StatusOK || !strings.Contains(got.Body.String(), `"semanticAvailable":false`) ||
				strings.Contains(got.Body.String(), `"semanticSummary"`) ||
				strings.Contains(got.Body.String(), `"semantic":[`) {
				t.Fatalf("fallback diff: %d %s", got.Code, got.Body)
			}
			var response diff.Response
			if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil {
				t.Fatalf("decode fallback diff: %v", err)
			}
			if len(response.Files) != 1 || response.Files[0].Path != "test.go" {
				t.Fatalf("fallback files = %+v, want test.go", response.Files)
			}
			hunks := response.Files[0].Hunks
			if len(hunks) != 1 || len(hunks[0].Lines) != 2 ||
				hunks[0].Lines[0].Kind != "del" || hunks[0].Lines[0].Text != "old" ||
				hunks[0].Lines[1].Kind != "add" || hunks[0].Lines[1].Text != "new" {
				t.Fatalf("fallback hunks = %+v, want removal of old and addition of new", hunks)
			}
			if marker != "" {
				if ran, err := os.ReadFile(marker); err != nil || string(ran) != "ran" {
					t.Fatalf("sem marker = %q, err = %v", ran, err)
				}
			}
		})
	}
}
