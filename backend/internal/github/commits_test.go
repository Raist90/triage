package github

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/Raist90/triage/backend/internal/gql"
)

func commitsTestClient(t *testing.T, handler http.HandlerFunc) *Client {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return &Client{
		token: "test",
		web:   &webClient{token: "test", http: server.Client(), baseURL: server.URL},
	}
}

type commitsGQLRequest struct {
	Query     string `json:"query"`
	Variables struct {
		Owner  string  `json:"owner"`
		Name   string  `json:"name"`
		Number int     `json:"number"`
		Before *string `json:"before"`
	} `json:"variables"`
}

// commitsGQLClient serves GraphQL commit list requests and records the before
// cursor of every call.
func commitsGQLClient(t *testing.T, respond func(before string, req commitsGQLRequest) string) (*Client, *[]string) {
	t.Helper()
	var befores []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req commitsGQLRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("decode request: %v", err)
			return
		}
		before := ""
		if req.Variables.Before != nil {
			before = *req.Variables.Before
		}
		befores = append(befores, before)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(respond(before, req)))
	}))
	t.Cleanup(server.Close)
	return &Client{token: "test", gql: gql.NewClient(server.URL, "test")}, &befores
}

func gqlCommit(n int, message, name, login, date string) string {
	if message == "" {
		message = fmt.Sprintf("c%d", n)
	}
	if name == "" {
		name = "A"
	}
	if date == "" {
		date = "2026-01-01T00:00:00Z"
	}
	user := "null"
	if login != "" {
		user = fmt.Sprintf(`{"login":%q}`, login)
	}
	return fmt.Sprintf(
		`{"commit":{"oid":"%040d","message":%q,"committedDate":%q,"author":{"name":%q,"user":%s}}}`,
		n, message, date, name, user,
	)
}

func commitNodes(from, to int) []string {
	nodes := make([]string, 0, to-from)
	for n := from; n < to; n++ {
		nodes = append(nodes, gqlCommit(n, "", "A", "", ""))
	}
	return nodes
}

func commitsPage(total int, nodes []string, hasPrevious bool, startCursor string) string {
	return fmt.Sprintf(
		`{"data":{"repository":{"pullRequest":{"commits":{"totalCount":%d,"pageInfo":{"hasPreviousPage":%t,"startCursor":%q},"nodes":[%s]}}}}}`,
		total, hasPrevious, startCursor, strings.Join(nodes, ","),
	)
}

func emptyCommitsPage() string {
	return commitsPage(0, nil, false, "")
}

func TestListPRCommitsReportsGitHubHeadRef(t *testing.T) {
	head := strings.Repeat("A", 40)
	client, _ := commitsGQLClient(t, func(before string, req commitsGQLRequest) string {
		if !strings.Contains(req.Query, "headRefOid") {
			t.Errorf("query = %q, want headRefOid", req.Query)
		}
		return fmt.Sprintf(
			`{"data":{"repository":{"pullRequest":{"headRefOid":%q,"commits":{"totalCount":0,"pageInfo":{"hasPreviousPage":false,"startCursor":""},"nodes":[]}}}}}`,
			head,
		)
	})
	result, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
	if err != nil {
		t.Fatalf("ListPRCommits: %v", err)
	}
	if result.HeadSHA != strings.ToLower(head) {
		t.Fatalf("HeadSHA = %q, want %q", result.HeadSHA, strings.ToLower(head))
	}
}

func TestListPRCommitsPaginatesFromHeadAndStopsOnShortPage(t *testing.T) {
	client, befores := commitsGQLClient(t, func(before string, req commitsGQLRequest) string {
		if !strings.Contains(req.Query, "PRCommits") {
			t.Errorf("query = %q, want the PR commits query", req.Query)
		}
		if req.Variables.Owner != "acme" || req.Variables.Name != "web" || req.Variables.Number != 42 {
			t.Errorf("variables = %+v", req.Variables)
		}
		switch before {
		case "":
			nodes := commitNodes(1, 100)
			nodes = append(nodes, gqlCommit(100, "\n\nsecond line title\nbody", "Fallback Name", "octocat", "2026-01-02T00:00:00Z"))
			return commitsPage(101, nodes, true, "cursor-1")
		case "cursor-1":
			return commitsPage(101, []string{gqlCommit(0, "", "A", "", "")}, false, "cursor-0")
		default:
			t.Errorf("unexpected before cursor %q", before)
			return emptyCommitsPage()
		}
	})

	result, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
	if err != nil {
		t.Fatalf("ListPRCommits: %v", err)
	}
	if len(result.Commits) != 101 {
		t.Fatalf("commits = %d, want 101", len(result.Commits))
	}
	if result.Truncated {
		t.Fatal("short page marked truncated")
	}
	if len(*befores) != 2 || (*befores)[0] != "" || (*befores)[1] != "cursor-1" {
		t.Fatalf("before cursors = %v, want two pages from the head", *befores)
	}
	last := result.Commits[100]
	if last.Title != "second line title" {
		t.Fatalf("title = %q", last.Title)
	}
	if last.Author != "octocat" {
		t.Fatalf("author = %q, want octocat", last.Author)
	}
	first := result.Commits[0]
	if first.Author != "A" || first.CommittedAt != "2026-01-01T00:00:00Z" {
		t.Fatalf("first commit = %+v", first)
	}
}

func TestListPRCommitsCapsAtFiveHundredKeepsNewest(t *testing.T) {
	windows := map[string][2]int{
		"":           {420, 520},
		"cursor-420": {320, 420},
		"cursor-320": {220, 320},
		"cursor-220": {120, 220},
		"cursor-120": {20, 120},
	}
	client, befores := commitsGQLClient(t, func(before string, req commitsGQLRequest) string {
		window, ok := windows[before]
		if !ok {
			t.Errorf("unexpected before cursor %q", before)
			return emptyCommitsPage()
		}
		return commitsPage(520, commitNodes(window[0], window[1]), true, fmt.Sprintf("cursor-%d", window[0]))
	})

	result, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
	if err != nil {
		t.Fatalf("ListPRCommits: %v", err)
	}
	if len(result.Commits) != 500 {
		t.Fatalf("commits = %d, want 500", len(result.Commits))
	}
	if !result.Truncated {
		t.Fatal("cap did not set Truncated")
	}
	if got := result.Commits[0].Title; got != "c20" {
		t.Fatalf("first kept commit = %q, want c20", got)
	}
	if got := result.Commits[499].Title; got != "c519" {
		t.Fatalf("last commit = %q, want c519 (head)", got)
	}
	if len(*befores) != 5 {
		t.Fatalf("requests = %v, want the five newest pages only", *befores)
	}
}

func TestListPRCommitsFetchesOnlyNewestWindow(t *testing.T) {
	windows := map[string][2]int{
		"":           {700, 800},
		"cursor-700": {600, 700},
		"cursor-600": {500, 600},
		"cursor-500": {400, 500},
		"cursor-400": {300, 400},
	}
	client, befores := commitsGQLClient(t, func(before string, req commitsGQLRequest) string {
		window, ok := windows[before]
		if !ok {
			t.Errorf("unexpected before cursor %q", before)
			return emptyCommitsPage()
		}
		return commitsPage(800, commitNodes(window[0], window[1]), true, fmt.Sprintf("cursor-%d", window[0]))
	})
	result, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
	if err != nil {
		t.Fatalf("ListPRCommits: %v", err)
	}
	if len(result.Commits) != 500 || result.Commits[0].Title != "c300" || result.Commits[499].Title != "c799" {
		t.Fatalf("kept %d commits from %q to %q", len(result.Commits), result.Commits[0].Title, result.Commits[len(result.Commits)-1].Title)
	}
	if len(*befores) != 5 || (*befores)[0] != "" {
		t.Fatalf("before cursors = %v, want the five newest pages", *befores)
	}
	if !result.Truncated {
		t.Fatal("cap did not set Truncated")
	}
}

func TestListPRCommitsExactCapIsNotTruncated(t *testing.T) {
	windows := map[string][2]int{
		"":           {400, 500},
		"cursor-400": {300, 400},
		"cursor-300": {200, 300},
		"cursor-200": {100, 200},
		"cursor-100": {0, 100},
	}
	client, _ := commitsGQLClient(t, func(before string, req commitsGQLRequest) string {
		window, ok := windows[before]
		if !ok {
			t.Errorf("unexpected before cursor %q", before)
			return emptyCommitsPage()
		}
		hasPrevious := window[0] > 0
		return commitsPage(500, commitNodes(window[0], window[1]), hasPrevious, fmt.Sprintf("cursor-%d", window[0]))
	})
	result, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
	if err != nil {
		t.Fatalf("ListPRCommits: %v", err)
	}
	if len(result.Commits) != 500 {
		t.Fatalf("commits = %d, want 500", len(result.Commits))
	}
	if result.Truncated {
		t.Fatal("exact cap marked truncated")
	}
}

func TestListPRCommitsEmptyPR(t *testing.T) {
	client, befores := commitsGQLClient(t, func(before string, req commitsGQLRequest) string {
		return emptyCommitsPage()
	})
	result, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
	if err != nil {
		t.Fatalf("ListPRCommits: %v", err)
	}
	if len(result.Commits) != 0 || result.Truncated {
		t.Fatalf("result = %+v, want no commits and not truncated", result)
	}
	if len(*befores) != 1 {
		t.Fatalf("before cursors = %v, want one request", *befores)
	}
}

func TestListPRCommitsMapsNotFoundTo404(t *testing.T) {
	cases := []struct {
		name     string
		response string
	}{
		{
			name:     "GraphQL field error",
			response: `{"errors":[{"message":"Could not resolve to a PullRequest","type":"NOT_FOUND"}]}`,
		},
		{
			name:     "null pull request",
			response: `{"data":{"repository":{"pullRequest":null}}}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			client, _ := commitsGQLClient(t, func(before string, req commitsGQLRequest) string {
				return tc.response
			})
			_, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
			var apiErr *gql.APIError
			if !errors.As(err, &apiErr) {
				t.Fatalf("error = %v, want *gql.APIError", err)
			}
			if apiErr.Status != 404 {
				t.Fatalf("status = %d, want 404", apiErr.Status)
			}
		})
	}
}

func TestCommitTitleFallsBackToShortSHA(t *testing.T) {
	sha := "abcdef1234567890"
	if got := commitTitle("\n   \n\t", sha); got != "abcdef1" {
		t.Fatalf("fallback title = %q", got)
	}
	long := strings.Repeat("x", maxCommitTitle+10)
	got := commitTitle(long, sha)
	if len([]rune(got)) != maxCommitTitle+1 || !strings.HasSuffix(got, "…") {
		t.Fatalf("long title = %q (len %d)", got, len([]rune(got)))
	}
}

func TestCommitDiffSendsAcceptAndRevalidatesWithETag(t *testing.T) {
	var mu sync.Mutex
	var accepts, etags []string
	client := commitsTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/repos/acme/web/commits/abc123" {
			t.Errorf("path = %s", r.URL.Path)
		}
		mu.Lock()
		accepts = append(accepts, r.Header.Get("Accept"))
		etags = append(etags, r.Header.Get("If-None-Match"))
		mu.Unlock()
		if r.Header.Get("If-None-Match") == `"one"` {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", `"one"`)
		_, _ = w.Write([]byte("diff --git a/a.go b/a.go\n"))
	})

	first, err := client.CommitDiff(context.Background(), "acme", "web", "abc123", "")
	if err != nil {
		t.Fatalf("first CommitDiff: %v", err)
	}
	if first.NotModified || !strings.Contains(string(first.Body), "a.go") || first.ETag != `"one"` {
		t.Fatalf("first result = %+v", first)
	}
	second, err := client.CommitDiff(context.Background(), "acme", "web", "abc123", `"one"`)
	if err != nil {
		t.Fatalf("second CommitDiff: %v", err)
	}
	if !second.NotModified || len(second.Body) != 0 {
		t.Fatalf("second result = %+v", second)
	}
	if accepts[0] != "application/vnd.github.diff" || accepts[1] != "application/vnd.github.diff" {
		t.Fatalf("accept headers = %v", accepts)
	}
	if etags[0] != "" || etags[1] != `"one"` {
		t.Fatalf("if-none-match headers = %v", etags)
	}
}

func TestCommitDiffDoesNotReuseAnotherCommitsBody(t *testing.T) {
	client := commitsTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", `"`+r.URL.Path+`"`)
		_, _ = w.Write([]byte("path " + r.URL.Path + "\n"))
	})
	one, err := client.CommitDiff(context.Background(), "acme", "web", "aaa", "")
	if err != nil {
		t.Fatal(err)
	}
	two, err := client.CommitDiff(context.Background(), "acme", "web", "bbb", "")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(two.Body), "aaa") || !strings.Contains(string(two.Body), "bbb") {
		t.Fatalf("bodies = %q / %q", one.Body, two.Body)
	}
}
