package github

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRestErrorMessageKeepsProviderReason(t *testing.T) {
	cases := []struct {
		name   string
		status int
		body   string
		want   string
	}{
		{
			name:   "merge forbidden keeps GitHub's reason",
			status: http.StatusForbidden,
			body:   `{"message":"Must have admin rights to Repository."}`,
			want:   "Must have admin rights to Repository.",
		},
		{
			name:   "forbidden without a message stays generic",
			status: http.StatusForbidden,
			body:   `{}`,
			want:   "provider rejected credentials",
		},
		{
			name:   "unauthorized stays generic",
			status: http.StatusUnauthorized,
			body:   `{"message":"Bad credentials"}`,
			want:   "provider rejected credentials",
		},
		{
			name:   "merge conflict keeps the reason",
			status: http.StatusConflict,
			body:   `{"message":"Head branch was modified. Review and try the merge again."}`,
			want:   "Head branch was modified. Review and try the merge again.",
		},
		{
			name:   "method not allowed falls back to the nested error",
			status: http.StatusMethodNotAllowed,
			body:   `{"errors":[{"message":"Pull Request is not mergeable"}]}`,
			want:   "Pull Request is not mergeable",
		},
		{
			name:   "unknown status without a message is bounded",
			status: http.StatusTeapot,
			body:   `{}`,
			want:   "provider request failed (status 418)",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := restErrorMessage(strings.NewReader(tc.body), tc.status)
			if got != tc.want {
				t.Fatalf("message = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestMergedHeadBranchFindsTheMergedPullRequest(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/repos/acme/web/pulls" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		query := r.URL.Query()
		if query.Get("state") != "closed" || query.Get("head") != "acme:feat/base" {
			t.Fatalf("query = %v", query)
		}
		_, _ = w.Write([]byte(`[{"number":7,"merged_at":"2026-06-15T12:00:00Z"},{"number":8,"merged_at":null}]`))
	}))
	defer server.Close()

	client := NewClientWithBaseURL("test", server.URL+"/graphql", server.URL)
	number, merged, err := client.MergedHeadBranch(context.Background(), "acme", "web", "feat/base")
	if err != nil {
		t.Fatalf("MergedHeadBranch: %v", err)
	}
	if !merged || number != 7 {
		t.Fatalf("merged = %v, number = %d", merged, number)
	}
}

func TestPRBaseReadsBaseAndDefaultBranch(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/repos/acme/web/pulls/12" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		_, _ = w.Write([]byte(`{"base":{"ref":"feat/base","repo":{"default_branch":"main"}}}`))
	}))
	defer server.Close()

	client := NewClientWithBaseURL("test", server.URL+"/graphql", server.URL)
	base, defaultBranch, err := client.PRBase(context.Background(), "acme", "web", 12)
	if err != nil {
		t.Fatalf("PRBase: %v", err)
	}
	if base != "feat/base" || defaultBranch != "main" {
		t.Fatalf("base = %q, default = %q", base, defaultBranch)
	}
}
