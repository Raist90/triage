package api

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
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
	server := NewServer(config.Default(), cache.New(t.TempDir()), client, nil, nil, nil, nil, nil, nil, testToken, nil)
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
