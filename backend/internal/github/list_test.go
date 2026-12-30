package github

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/gql"
)

type listTestRequest struct {
	Query string `json:"query"`
}

// listFixture is one repo's canned reply: a provider status (0 means 200), the
// PR number to return and the user logins GitHub reports in reviewRequests.
type listFixture struct {
	status    int
	number    int
	requested []string
}

// listTestServer answers one repo search per request. replies maps a repo name
// to its canned reply.
func listTestServer(
	t *testing.T,
	replies map[string]listFixture,
) (*httptest.Server, func() map[string]int) {
	t.Helper()

	var mu sync.Mutex
	calls := map[string]int{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request listTestRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Errorf("decode request: %v", err)
			return
		}
		name := ""
		for candidate := range replies {
			if strings.Contains(request.Query, "repo:"+candidate) {
				name = candidate
				break
			}
		}
		if name == "" {
			t.Errorf("query names no known repo: %s", request.Query)
			return
		}
		mu.Lock()
		calls[name]++
		mu.Unlock()

		reply := replies[name]
		if reply.status != 0 {
			w.WriteHeader(reply.status)
			return
		}
		// The slow repo answers last, so ordering cannot come from arrival.
		if strings.Contains(name, "slow") {
			time.Sleep(30 * time.Millisecond)
		}
		reviewRequests := make([]string, 0, len(reply.requested))
		for _, login := range reply.requested {
			reviewRequests = append(reviewRequests, `{"requestedReviewer":{"login":`+strconv.Quote(login)+`}}`)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"viewer":{"login":"viewer"},"r0":{"nodes":[{"__typename":"PullRequest","number":` +
			strconv.Itoa(reply.number) + `,"author":{"login":"someone","avatarUrl":"https://example.com/avatar"},"repository":{"defaultBranchRef":{"name":"trunk"},"nameWithOwner":` +
			strconv.Quote(name) + `},"reviewRequests":{"nodes":[` + strings.Join(reviewRequests, ",") + `]}}]}}}`))
	}))
	t.Cleanup(server.Close)

	return server, func() map[string]int {
		mu.Lock()
		defer mu.Unlock()
		snapshot := make(map[string]int, len(calls))
		for name, count := range calls {
			snapshot[name] = count
		}
		return snapshot
	}
}

func TestListPRsMergesReposInConfigOrder(t *testing.T) {
	server, _ := listTestServer(t, map[string]listFixture{
		"acme/slow": {number: 1},
		"acme/fast": {number: 2},
	})
	client := &Client{token: "test", gql: gql.NewClient(server.URL, "test")}

	result, err := client.ListPRs(context.Background(), TabAll, "", []string{"acme/slow", "acme/fast"})
	if err != nil {
		t.Fatalf("ListPRs: %v", err)
	}
	if result.Viewer.Login != "viewer" {
		t.Fatalf("viewer = %q, want viewer", result.Viewer.Login)
	}
	if len(result.PRs) != 2 {
		t.Fatalf("prs = %d, want 2", len(result.PRs))
	}
	if got := result.PRs[0].AuthorAvatarURL; got != "https://example.com/avatar" {
		t.Fatalf("author avatar = %q", got)
	}
	if result.PRs[0].DefaultBranch != "trunk" {
		t.Fatalf("default branch = %q, want trunk", result.PRs[0].DefaultBranch)
	}
	if result.PRs[0].Number != 1 || result.PRs[1].Number != 2 {
		t.Fatalf("prs = [%d %d], want config order [1 2]", result.PRs[0].Number, result.PRs[1].Number)
	}
}

func TestListPRsRetriesAProvider5xxOnce(t *testing.T) {
	server, calls := listTestServer(t, map[string]listFixture{
		"acme/good": {number: 1},
		"acme/bad":  {status: http.StatusBadGateway},
	})
	client := &Client{token: "test", gql: gql.NewClient(server.URL, "test")}

	_, err := client.ListPRs(context.Background(), TabAll, "", []string{"acme/good", "acme/bad"})
	if err == nil {
		t.Fatal("ListPRs succeeded with a failing repo")
	}
	var apiErr *gql.APIError
	if !errors.As(err, &apiErr) || apiErr.Status != http.StatusBadGateway {
		t.Fatalf("err = %v, want a 502 APIError", err)
	}
	if got := calls()["acme/bad"]; got != 2 {
		t.Fatalf("bad repo calls = %d, want 2 (one retry)", got)
	}
	if got := calls()["acme/good"]; got != 1 {
		t.Fatalf("good repo calls = %d, want 1", got)
	}
}

// TestListPRsBoundsConcurrentRepoRequests proves ListPRs overlaps repo queries
// while staying inside listConcurrency. The server holds each request briefly,
// so a fully sequential implementation peaks at one instead of passing.
func TestListPRsBoundsConcurrentRepoRequests(t *testing.T) {
	repos := make([]string, 0, listConcurrency+3)
	for index := range listConcurrency + 3 {
		repos = append(repos, "acme/repo"+strconv.Itoa(index))
	}

	var inFlight, peak atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		current := inFlight.Add(1)
		defer inFlight.Add(-1)
		for {
			seen := peak.Load()
			if current <= seen || peak.CompareAndSwap(seen, current) {
				break
			}
		}
		time.Sleep(20 * time.Millisecond)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"viewer":{"login":"viewer"},"r0":{"nodes":[]}}}`))
	}))
	t.Cleanup(server.Close)

	client := &Client{token: "test", gql: gql.NewClient(server.URL, "test")}
	if _, err := client.ListPRs(context.Background(), TabAll, "", repos); err != nil {
		t.Fatalf("ListPRs: %v", err)
	}

	got := peak.Load()
	if got < 2 {
		t.Fatalf("peak in-flight requests = %d, want at least 2 (repos must be fetched concurrently)", got)
	}
	if got > listConcurrency {
		t.Fatalf("peak in-flight requests = %d, want at most listConcurrency = %d", got, listConcurrency)
	}
}

func TestListPRsMarksViewerReviewRequested(t *testing.T) {
	server, _ := listTestServer(t, map[string]listFixture{
		"acme/other": {number: 1, requested: []string{"someone"}},
		"acme/mine":  {number: 2, requested: []string{"viewer"}},
	})
	client := &Client{token: "test", gql: gql.NewClient(server.URL, "test")}

	result, err := client.ListPRs(context.Background(), TabAll, "", []string{"acme/other", "acme/mine"})
	if err != nil {
		t.Fatalf("ListPRs: %v", err)
	}
	if len(result.PRs) != 2 {
		t.Fatalf("prs = %d, want 2", len(result.PRs))
	}
	if result.PRs[0].ReviewRequested {
		t.Fatalf("PR %d marked review requested for a different user, want false", result.PRs[0].Number)
	}
	if !result.PRs[1].ReviewRequested {
		t.Fatalf("PR %d not marked review requested for the viewer", result.PRs[1].Number)
	}
}

func TestMyPRsPaginatesAndReportsIncompleteRepos(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request listTestRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			return
		}
		if strings.Contains(request.Query, "repo:acme/failed") {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if !strings.Contains(request.Query, "author:@me") {
			t.Error("owner search lost the Viewer qualifier")
		}
		w.Header().Set("Content-Type", "application/json")
		number, more := 1, true
		cursor := "next"
		if strings.Contains(request.Query, "repo:acme/capped") {
			// A changing cursor reaches the deliberate cap.
			for i := 1; i < ownerPageLimit; i++ {
				if strings.Contains(request.Query, "after: "+strconv.Quote(strconv.Itoa(i))) {
					number = i + 1
					break
				}
			}
			cursor = strconv.Itoa(number)
		} else if strings.Contains(request.Query, `after: "next"`) {
			number, more = 2, false
		}
		_, _ = w.Write([]byte(`{"data":{"viewer":{"login":"viewer"},"r0":{"pageInfo":{"hasNextPage":` + strconv.FormatBool(more) + `,"endCursor":` + strconv.Quote(cursor) + `},"nodes":[{"__typename":"PullRequest","number":` + strconv.Itoa(number) + `}]}}}`))
	}))
	defer server.Close()
	client := &Client{token: "test", gql: gql.NewClient(server.URL, "test")}
	result, err := client.ListPRs(context.Background(), TabMine, "", []string{"acme/good", "acme/failed", "acme/capped"})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.PRs) != 2+ownerPageLimit || result.PRs[1].Number != 2 {
		t.Fatalf("unexpected pages: %+v", result)
	}
	if len(result.IncompleteRepos) != 2 || result.IncompleteRepos[0].Status != "failed" || result.IncompleteRepos[1].Status != "capped" {
		t.Fatalf("unexpected coverage: %+v", result.IncompleteRepos)
	}
	if _, err := client.ListPRs(context.Background(), TabMine, "", []string{"acme/failed"}); err == nil {
		t.Fatal("all repos failed, expected a fetch error")
	}
}
