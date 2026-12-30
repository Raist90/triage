package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/github"
)

// mergeTestHandler builds a server whose provider answers the merge guard
// queries and counts squash merge requests.
func mergeTestHandler(t *testing.T, base, defaultBranch, mergedNodes string) (http.Handler, *int) {
	t.Helper()
	mergeCalls := 0
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/graphql" {
			var req struct {
				Query string `json:"query"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Errorf("decode query: %v", err)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			switch {
			case strings.Contains(req.Query, "PRBase"):
				fmt.Fprintf(w, `{"data":{"repository":{"defaultBranchRef":{"name":%q},"pullRequest":{"baseRefName":%q}}}}`, defaultBranch, base)
			case strings.Contains(req.Query, "MergedHeadBranch"):
				fmt.Fprintf(w, `{"data":{"repository":{"pullRequests":{"nodes":%s}}}}`, mergedNodes)
			default:
				t.Errorf("unexpected query: %s", req.Query)
				w.WriteHeader(http.StatusBadRequest)
			}
			return
		}
		if r.Method == http.MethodPut && r.URL.Path == "/repos/acme/web/pulls/1/merge" {
			mergeCalls++
			_, _ = io.WriteString(w, `{"merged":true}`)
			return
		}
		t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
		w.WriteHeader(http.StatusNotFound)
	}))
	t.Cleanup(provider.Close)

	client := github.NewClientWithBaseURL("test", provider.URL+"/graphql", provider.URL)
	server := NewServer(config.Default(), cache.New(t.TempDir()), client, nil, nil, nil, nil, nil, testToken, nil)
	return server.Handler(), &mergeCalls
}

func TestPRMergeRejectsBaseBranchOfMergedPR(t *testing.T) {
	handler, mergeCalls := mergeTestHandler(t, "feat/base", "main",
		`[{"number":7,"mergedAt":"2026-06-15T12:00:00Z","headRepositoryOwner":{"login":"acme"}}]`)

	recorder := serve(handler, http.MethodPost, "/pr/acme/web/1/merge", `{"method":"squash","sha":"abc"}`)
	if recorder.Code != http.StatusConflict {
		t.Fatalf("status = %d, want 409 (body %s)", recorder.Code, recorder.Body.String())
	}
	var envelope ErrorEnvelope
	if err := json.NewDecoder(recorder.Body).Decode(&envelope); err != nil {
		t.Fatalf("decode error: %v", err)
	}
	if envelope.Error.Code != codeConflict {
		t.Fatalf("code = %q, want %q", envelope.Error.Code, codeConflict)
	}
	if !strings.Contains(envelope.Error.Message, "feat/base") || !strings.Contains(envelope.Error.Message, "#7") {
		t.Fatalf("message = %q", envelope.Error.Message)
	}
	if *mergeCalls != 0 {
		t.Fatalf("merge calls = %d, want 0", *mergeCalls)
	}
}

func TestPRMergeAllowsNonDefaultBaseWithUnmergedPR(t *testing.T) {
	handler, mergeCalls := mergeTestHandler(t, "feat/base", "main",
		`[{"number":8,"mergedAt":null,"headRepositoryOwner":{"login":"acme"}}]`)

	recorder := serve(handler, http.MethodPost, "/pr/acme/web/1/merge", `{"method":"squash","sha":"abc"}`)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", recorder.Code, recorder.Body.String())
	}
	if *mergeCalls != 1 {
		t.Fatalf("merge calls = %d, want 1", *mergeCalls)
	}
}
