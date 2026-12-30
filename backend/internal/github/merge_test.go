package github

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestMergedHeadBranchFindsTheMergedPullRequest(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Query     string `json:"query"`
			Variables struct {
				Owner  string `json:"owner"`
				Name   string `json:"name"`
				Branch string `json:"branch"`
			} `json:"variables"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if !strings.Contains(req.Query, "MergedHeadBranch") {
			t.Fatalf("query = %s", req.Query)
		}
		if req.Variables.Owner != "acme" || req.Variables.Name != "web" || req.Variables.Branch != "feat/base" {
			t.Fatalf("variables = %+v", req.Variables)
		}
		_, _ = w.Write([]byte(`{"data":{"repository":{"pullRequests":{"nodes":[
			{"number":8,"mergedAt":null,"headRepositoryOwner":{"login":"acme"}},
			{"number":7,"mergedAt":"2026-06-15T12:00:00Z","headRepositoryOwner":{"login":"acme"}}
		]}}}}`))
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

func TestMergedHeadBranchIgnoresClosedUnmergedPullRequests(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"data":{"repository":{"pullRequests":{"nodes":[
			{"number":8,"mergedAt":null,"headRepositoryOwner":{"login":"acme"}}
		]}}}}`))
	}))
	defer server.Close()

	client := NewClientWithBaseURL("test", server.URL+"/graphql", server.URL)
	number, merged, err := client.MergedHeadBranch(context.Background(), "acme", "web", "feat/base")
	if err != nil {
		t.Fatalf("MergedHeadBranch: %v", err)
	}
	if merged || number != 0 {
		t.Fatalf("merged = %v, number = %d", merged, number)
	}
}

func TestPRBaseReadsBaseAndDefaultBranch(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Query string `json:"query"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if !strings.Contains(req.Query, "PRBase") {
			t.Fatalf("query = %s", req.Query)
		}
		_, _ = w.Write([]byte(`{"data":{"repository":{
			"defaultBranchRef":{"name":"main"},
			"pullRequest":{"baseRefName":"feat/base"}
		}}}`))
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
