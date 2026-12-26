package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/Raist90/triage/backend/internal/github"
)

func TestPRDiffRejectsRetargetDuringFetch(t *testing.T) {
	const verifiedPatch = `diff --git a/test.go b/test.go
--- a/test.go
+++ b/test.go
@@ -1 +1 @@
-old
+new
`
	var diffRequests atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			if diffRequests.Add(1) == 1 {
				fmt.Fprint(w, "unverified diff")
				return
			}
			fmt.Fprint(w, verifiedPatch)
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
		got := serve(handler, http.MethodGet, route, "")
		if got.Code != http.StatusOK {
			t.Fatalf("verified revision: %d %s", got.Code, got.Body)
		}
		var response diff.Response
		if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil {
			t.Fatalf("decode diff response: %v", err)
		}
		if response.BaseBranch != "release" || response.HeadSHA != testHeadSHA {
			t.Fatalf("revision = %s at %s, want release at %s", response.BaseBranch, response.HeadSHA, testHeadSHA)
		}
		if len(response.Files) != 1 || response.Files[0].Path != "test.go" {
			t.Fatalf("files = %+v, want test.go", response.Files)
		}
		hunks := response.Files[0].Hunks
		if len(hunks) != 1 || len(hunks[0].Lines) != 2 ||
			hunks[0].Lines[0].Kind != "del" || hunks[0].Lines[0].Text != "old" ||
			hunks[0].Lines[1].Kind != "add" || hunks[0].Lines[1].Text != "new" {
			t.Fatalf("hunks = %+v, want removal of old and addition of new", hunks)
		}
	}
	if got := diffRequests.Load(); got != 2 {
		t.Fatalf("diff downloads = %d, want 2", got)
	}
}
