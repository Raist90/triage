package github

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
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

func TestListPRCommitsPaginatesAndStopsOnShortPage(t *testing.T) {
	pages := map[string]int{}
	client := commitsTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/repos/acme/web/pulls/42/commits" {
			t.Errorf("path = %s", r.URL.Path)
		}
		page := r.URL.Query().Get("page")
		pages[page]++
		if r.URL.Query().Get("per_page") != "100" {
			t.Errorf("per_page = %s", r.URL.Query().Get("per_page"))
		}
		w.Header().Set("Content-Type", "application/json")
		switch page {
		case "1":
			items := make([]string, 100)
			for i := range items {
				items[i] = fmt.Sprintf(`{"sha":"%040d","commit":{"message":"commit %d","author":{"name":"A","date":"2026-01-01T00:00:00Z"}}}`, i, i)
			}
			_, _ = w.Write([]byte("[" + strings.Join(items, ",") + "]"))
		case "2":
			_, _ = w.Write([]byte(`[{"sha":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","commit":{"message":"\n\nsecond line title\nbody","author":{"name":"Fallback Name","date":"2026-01-02T00:00:00Z"}},"author":{"login":"octocat"}}]`))
		default:
			t.Errorf("unexpected page %s", page)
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
	if pages["1"] != 1 || pages["2"] != 1 || len(pages) != 2 {
		t.Fatalf("pages = %v, want pages 1 and 2 once", pages)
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
	requests := map[string]int{}
	client := commitsTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		page := r.URL.Query().Get("page")
		requests[page]++
		if page == "1" {
			w.Header().Set("Link", `<https://api.github.com/repos/acme/web/pulls/42/commits?per_page=100&page=6>; rel="last"`)
		}
		items := []string{}
		base := (map[string]int{"1": 0, "2": 100, "3": 200, "4": 300, "5": 400, "6": 500})[page]
		count := 100
		if page == "6" {
			count = 20
		}
		for i := 0; i < count; i++ {
			n := base + i
			items = append(items, fmt.Sprintf(`{"sha":"%040d","commit":{"message":"c%d","author":{"name":"A"}}}`, n, n))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte("[" + strings.Join(items, ",") + "]"))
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
	if requests["1"] != 1 || len(requests) != 6 || requests["7"] != 0 {
		t.Fatalf("requests = %v, want pages 1-6 once each", requests)
	}
}

func TestListPRCommitsWithoutLinkWalksPastThousandAndKeepsHead(t *testing.T) {
	requests := map[string]int{}
	client := commitsTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		page := r.URL.Query().Get("page")
		requests[page]++
		pageNumber, _ := strconv.Atoi(page)
		base := (pageNumber - 1) * 100
		count := 100
		if page == "13" {
			count = 30
		}
		items := make([]string, count)
		for i := range items {
			n := base + i
			items[i] = fmt.Sprintf(`{"sha":"%040d","commit":{"message":"c%d","author":{"name":"A"}}}`, n, n)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte("[" + strings.Join(items, ",") + "]"))
	})
	result, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
	if err != nil {
		t.Fatalf("ListPRCommits: %v", err)
	}
	if len(result.Commits) != 500 {
		t.Fatalf("commits = %d, want 500", len(result.Commits))
	}
	if got := result.Commits[0].Title; got != "c730" {
		t.Fatalf("first kept commit = %q, want c730", got)
	}
	if got := result.Commits[499].Title; got != "c1229" {
		t.Fatalf("last commit = %q, want c1229 (head)", got)
	}
	if !result.Truncated {
		t.Fatal("cap did not set Truncated")
	}
	if len(requests) != 13 || requests["13"] != 1 {
		t.Fatalf("requests = %v, want pages 1-13 once each", requests)
	}
}

func TestListPRCommitsLinkFetchesLastWindowOnly(t *testing.T) {
	requests := []string{}
	client := commitsTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		page := r.URL.Query().Get("page")
		requests = append(requests, page)
		if page == "1" {
			w.Header().Set("Link", `<https://api.github.com/repos/acme/web/pulls/42/commits?per_page=100&page=8>; rel="last"`)
		}
		items := make([]string, 100)
		for i := range items {
			n := 0
			// pages 3-8 hold commits 200-799
			switch page {
			case "3":
				n = 200 + i
			case "4":
				n = 300 + i
			case "5":
				n = 400 + i
			case "6":
				n = 500 + i
			case "7":
				n = 600 + i
			case "8":
				n = 700 + i
			default:
				n = i
			}
			items[i] = fmt.Sprintf(`{"sha":"%040d","commit":{"message":"c%d","author":{"name":"A"}}}`, n, n)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte("[" + strings.Join(items, ",") + "]"))
	})
	result, err := client.ListPRCommits(context.Background(), "acme", "web", 42)
	if err != nil {
		t.Fatalf("ListPRCommits: %v", err)
	}
	if len(result.Commits) != 500 || result.Commits[0].Title != "c300" || result.Commits[499].Title != "c799" {
		t.Fatalf("kept %d commits from %q to %q", len(result.Commits), result.Commits[0].Title, result.Commits[len(result.Commits)-1].Title)
	}
	if len(requests) != 7 || requests[0] != "1" {
		t.Fatalf("requests = %v, want probe plus pages 3-8", requests)
	}
	if !result.Truncated {
		t.Fatal("cap did not set Truncated")
	}
}

func TestListPRCommitsExactCapIsNotTruncated(t *testing.T) {
	client := commitsTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		page := r.URL.Query().Get("page")
		base := (map[string]int{"1": 0, "2": 100, "3": 200, "4": 300, "5": 400})[page]
		items := []string{}
		if page != "6" {
			items = make([]string, 100)
			for i := range items {
				items[i] = fmt.Sprintf(`{"sha":"%040d","commit":{"message":"c%d","author":{"name":"A"}}}`, base+i, base+i)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte("[" + strings.Join(items, ",") + "]"))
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
