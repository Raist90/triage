package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/prdependencies"
)

type depFixture struct {
	state       string
	missing     bool
	rateLimited bool
}

type depProvider struct {
	mu       sync.Mutex
	prs      map[string]depFixture
	listRows map[string][]int
	calls    map[string]int
	server   *httptest.Server
}

var searchRepoPattern = regexp.MustCompile(`repo:([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)`)

func newDepProvider(t *testing.T) *depProvider {
	t.Helper()
	p := &depProvider{
		prs:      map[string]depFixture{},
		listRows: map[string][]int{},
		calls:    map[string]int{},
	}
	p.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Query     string         `json:"query"`
			Variables map[string]any `json:"variables"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(body.Query, "search(") {
			match := searchRepoPattern.FindStringSubmatch(body.Query)
			repo := ""
			if len(match) == 2 {
				repo = strings.ToLower(match[1])
			}
			p.mu.Lock()
			numbers := append([]int{}, p.listRows[repo]...)
			p.mu.Unlock()
			nodes := make([]map[string]any, 0, len(numbers))
			for _, number := range numbers {
				owner, name, _ := strings.Cut(repo, "/")
				nodes = append(nodes, searchNode(owner, name, number))
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": map[string]any{
					"viewer": map[string]any{"login": "viewer"},
					"r0": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false, "endCursor": ""},
						"nodes":    nodes,
					},
				},
			})
			return
		}
		owner, _ := body.Variables["owner"].(string)
		name, _ := body.Variables["name"].(string)
		number := int(body.Variables["number"].(float64))
		key := strings.ToLower(owner+"/"+name) + "#" + fmt.Sprint(number)
		p.mu.Lock()
		p.calls[key]++
		fixture, ok := p.prs[key]
		p.mu.Unlock()
		if fixture.rateLimited {
			http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
			return
		}
		if !ok || fixture.missing {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"errors": []map[string]any{{"type": "NOT_FOUND", "message": "Could not resolve to a PullRequest"}},
			})
			return
		}
		state := fixture.state
		if state == "" {
			state = "OPEN"
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"data": map[string]any{
				"viewer": map[string]any{"login": "viewer"},
				"repository": map[string]any{
					"pullRequest": map[string]any{
						"number":             number,
						"title":              fmt.Sprintf("%s #%d", key, number),
						"url":                fmt.Sprintf("https://github.com/%s/%s/pull/%d", owner, name, number),
						"body":               "",
						"state":              state,
						"isDraft":            false,
						"mergeable":          "MERGEABLE",
						"mergeStateStatus":   "CLEAN",
						"headRefName":        "feature",
						"headRefOid":         strings.Repeat("a", 40),
						"baseRefName":        "main",
						"baseRefOid":         strings.Repeat("b", 40),
						"reviewDecision":     "",
						"createdAt":          "2026-06-15T09:00:00Z",
						"updatedAt":          "2026-06-15T10:00:00Z",
						"additions":          1,
						"deletions":          0,
						"changedFiles":       1,
						"author":             map[string]any{"login": "viewer"},
						"repository":         map[string]any{"nameWithOwner": owner + "/" + name, "squashMergeAllowed": true},
						"commits":            map[string]any{"totalCount": 1, "nodes": []any{}},
						"reviews":            map[string]any{"nodes": []any{}},
						"pendingReviews":     map[string]any{"nodes": []any{}},
						"comments":           map[string]any{"nodes": []any{}},
						"reviewThreads":      map[string]any{"nodes": []any{}},
						"mergedBy":           map[string]any{"login": ""},
						"mergeCommit":        map[string]any{"oid": ""},
						"viewerLatestReview": map[string]any{"state": ""},
					},
				},
			},
		})
	}))
	t.Cleanup(p.server.Close)
	return p
}

func searchNode(owner, name string, number int) map[string]any {
	return map[string]any{
		"__typename":       "PullRequest",
		"number":           number,
		"title":            fmt.Sprintf("%s/%s #%d", owner, name, number),
		"url":              fmt.Sprintf("https://github.com/%s/%s/pull/%d", owner, name, number),
		"updatedAt":        "2026-06-15T10:00:00Z",
		"isDraft":          false,
		"state":            "OPEN",
		"headRefName":      "feature",
		"headRefOid":       strings.Repeat("a", 40),
		"baseRefName":      "main",
		"baseRefOid":       strings.Repeat("b", 40),
		"mergeable":        "MERGEABLE",
		"mergeStateStatus": "CLEAN",
		"reviewDecision":   "",
		"additions":        1,
		"deletions":        0,
		"changedFiles":     1,
		"author":           map[string]any{"login": "viewer"},
		"repository":       map[string]any{"nameWithOwner": owner + "/" + name, "squashMergeAllowed": true},
		"commits": map[string]any{
			"totalCount": 1,
			"nodes":      []any{},
		},
		"reviewRequests": map[string]any{"nodes": []any{}},
	}
}

type depTestAPI struct {
	server   *Server
	store    *prdependencies.Store
	provider *depProvider
}

func newDepTestAPI(t *testing.T) *depTestAPI {
	t.Helper()
	provider := newDepProvider(t)
	cfg := config.Default()
	cfg.Repos = []config.Repo{
		{Owner: "acme", Name: "api"},
		{Owner: "acme", Name: "web"},
	}
	store := prdependencies.NewStore(t.TempDir())
	gh := github.NewClientWithBaseURL("test", provider.server.URL+"/graphql", provider.server.URL)
	server := NewServer(cfg, cache.New(t.TempDir()), gh, nil, nil, store, nil, nil, nil, "token", nil)
	return &depTestAPI{server: server, store: store, provider: provider}
}

func depRequest(t *testing.T, api *depTestAPI, method, path string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var payload []byte
	if body != nil {
		payload, _ = json.Marshal(body)
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer token")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	api.server.Handler().ServeHTTP(rec, req)
	return rec
}

func TestDependencyHTTPAddReadRemoveAndValidation(t *testing.T) {
	api := newDepTestAPI(t)
	api.provider.prs["acme/web#10"] = depFixture{state: "OPEN"}
	api.provider.prs["acme/api#20"] = depFixture{state: "OPEN"}
	api.provider.prs["acme/api#21"] = depFixture{state: "MERGED"}
	api.provider.prs["acme/api#22"] = depFixture{state: "CLOSED"}

	add := func(number int) *httptest.ResponseRecorder {
		return depRequest(t, api, http.MethodPost, "/pr/acme/web/10/dependencies", map[string]any{
			"repo": "acme/api", "number": number, "rationale": " API fields land first ",
		})
	}
	if rec := add(20); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"state":"open"`) || !strings.Contains(rec.Body.String(), `"rationale":"API fields land first"`) {
		t.Fatalf("add open: %d %s", rec.Code, rec.Body)
	}
	if rec := add(20); rec.Code != 200 {
		t.Fatalf("duplicate add: %d %s", rec.Code, rec.Body)
	}
	if rec := depRequest(t, api, http.MethodGet, "/pr/ACME/WEB/10/dependencies", nil); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"number":20`) {
		t.Fatalf("read: %d %s", rec.Code, rec.Body)
	}
	if rec := depRequest(t, api, http.MethodGet, "/pr/ACME/WEB/10", nil); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"dependencies":[{`) {
		t.Fatalf("detail: %d %s", rec.Code, rec.Body)
	}
	if rec := add(21); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"state":"merged"`) {
		t.Fatalf("add merged: %d %s", rec.Code, rec.Body)
	}
	if rec := add(22); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"state":"closed"`) {
		t.Fatalf("add closed: %d %s", rec.Code, rec.Body)
	}
	if rec := add(999); rec.Code != http.StatusNotFound {
		t.Fatalf("add missing upstream: %d %s", rec.Code, rec.Body)
	}
	if rec := depRequest(t, api, http.MethodPost, "/pr/acme/web/10/dependencies", map[string]any{
		"repo": "other/repo", "number": 1,
	}); rec.Code != http.StatusNotFound {
		t.Fatalf("add untracked upstream: %d %s", rec.Code, rec.Body)
	}
	list, err := api.store.List("acme", "web", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 3 {
		t.Fatalf("stored edges = %d, want 3 after rejected add", len(list))
	}
	if rec := depRequest(t, api, http.MethodDelete, "/pr/ACME/WEB/10/dependencies/ACME/API/21", nil); rec.Code != 200 || strings.Contains(rec.Body.String(), `"number":21`) {
		t.Fatalf("remove: %d %s", rec.Code, rec.Body)
	}
	// Remove a link whose upstream repo was removed from settings.
	api.server.cfg.Repos = []config.Repo{{Owner: "acme", Name: "web"}}
	if rec := depRequest(t, api, http.MethodDelete, "/pr/acme/web/10/dependencies/acme/api/22", nil); rec.Code != 200 || strings.Contains(rec.Body.String(), `"number":22`) {
		t.Fatalf("remove after untracking upstream: %d %s", rec.Code, rec.Body)
	}
	if rec := depRequest(t, api, http.MethodGet, "/pr/acme/web/10/dependencies", nil); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"state":"unknown"`) {
		t.Fatalf("untracked upstream should read unknown: %d %s", rec.Code, rec.Body)
	}
}

func TestDependencyListJoinsStatesDedupesAndBoundsLookups(t *testing.T) {
	api := newDepTestAPI(t)
	api.provider.listRows["acme/api"] = []int{129, 130}
	api.provider.listRows["acme/web"] = []int{214}
	api.provider.prs["acme/api#128"] = depFixture{state: "OPEN"}
	api.provider.prs["acme/api#127"] = depFixture{rateLimited: true}
	api.provider.prs["acme/api#126"] = depFixture{missing: true}
	api.provider.prs["acme/api#125"] = depFixture{state: "MERGED"}
	api.provider.prs["acme/api#124"] = depFixture{state: "CLOSED"}

	mustAdd := func(downOwner, downRepo string, downNumber int, upOwner, upRepo string, upNumber int) {
		t.Helper()
		if _, _, err := api.store.Add(
			prdependencies.Ref{Owner: downOwner, Repo: downRepo, Number: downNumber},
			prdependencies.Ref{Owner: upOwner, Repo: upRepo, Number: upNumber},
			prdependencies.Input{},
		); err != nil {
			t.Fatal(err)
		}
	}
	mustAdd("acme", "web", 214, "acme", "api", 130) // loaded row, open
	mustAdd("acme", "web", 214, "acme", "api", 128) // missing row, open metadata
	mustAdd("acme", "web", 214, "acme", "api", 125) // merged metadata
	mustAdd("acme", "web", 214, "acme", "api", 124) // closed metadata
	mustAdd("acme", "web", 214, "acme", "api", 127) // rate-limited -> unknown
	mustAdd("acme", "web", 214, "acme", "api", 126) // inaccessible -> unknown
	mustAdd("acme", "api", 129, "acme", "api", 128) // same upstream deduped

	rec := depRequest(t, api, http.MethodGet, "/prs?tab=mine", nil)
	if rec.Code != 200 {
		t.Fatalf("list: %d %s", rec.Code, rec.Body)
	}
	var body struct {
		Dependencies map[string][]PRListDependency `json:"dependencies"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Dependencies["acme/web#214"]) != 6 || len(body.Dependencies["acme/api#129"]) != 1 {
		t.Fatalf("dependencies = %+v", body.Dependencies)
	}
	states := map[string]string{}
	for _, dependency := range body.Dependencies["acme/web#214"] {
		states[fmt.Sprintf("acme/api#%d", dependency.Number)] = dependency.State
	}
	want := map[string]string{
		"acme/api#130": "open",
		"acme/api#128": "open",
		"acme/api#125": "merged",
		"acme/api#124": "closed",
		"acme/api#127": "unknown",
		"acme/api#126": "unknown",
	}
	for key, state := range want {
		if states[key] != state {
			t.Fatalf("%s state = %q, want %q (all %+v)", key, states[key], state, states)
		}
	}
	api.provider.mu.Lock()
	calls := map[string]int{}
	for key, count := range api.provider.calls {
		calls[key] = count
	}
	api.provider.mu.Unlock()
	if calls["acme/api#130"] != 0 {
		t.Fatalf("loaded open row should not fetch metadata, calls = %+v", calls)
	}
	if calls["acme/api#128"] != 1 {
		t.Fatalf("shared upstream fetched %d times, want 1 (%+v)", calls["acme/api#128"], calls)
	}
	if calls["acme/api#127"] != 1 || calls["acme/api#126"] != 1 {
		t.Fatalf("failed upstream lookups = %+v", calls)
	}
	// A second answer reuses the provider caches.
	rec = depRequest(t, api, http.MethodGet, "/prs?tab=mine", nil)
	if rec.Code != 200 {
		t.Fatalf("second list: %d %s", rec.Code, rec.Body)
	}
	api.provider.mu.Lock()
	defer api.provider.mu.Unlock()
	if api.provider.calls["acme/api#128"] != 1 {
		t.Fatalf("cached upstream fetched again: %+v", api.provider.calls)
	}
}

func TestDependencyListBoundsMetadataWork(t *testing.T) {
	provider := newDepProvider(t)
	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "acme", Name: "web"}}
	store := prdependencies.NewStore(t.TempDir())
	gh := github.NewClientWithBaseURL("test", provider.server.URL+"/graphql", provider.server.URL)
	server := NewServer(cfg, cache.New(t.TempDir()), gh, nil, nil, store, nil, nil, nil, "token", nil)
	api := &depTestAPI{server: server, store: store, provider: provider}
	provider.listRows["acme/web"] = []int{1, 2}
	// Two downstream PRs each carry 15 unique missing upstreams.
	for down := 1; down <= 2; down++ {
		for i := 0; i < 15; i++ {
			upstream := down*100 + i + 1
			provider.prs[fmt.Sprintf("acme/web#%d", upstream)] = depFixture{state: "OPEN"}
			if _, _, err := store.Add(
				prdependencies.Ref{Owner: "acme", Repo: "web", Number: down},
				prdependencies.Ref{Owner: "acme", Repo: "web", Number: upstream},
				prdependencies.Input{},
			); err != nil {
				t.Fatal(err)
			}
		}
	}
	if rec := depRequest(t, api, http.MethodGet, "/prs?tab=mine", nil); rec.Code != 200 {
		t.Fatalf("list: %d %s", rec.Code, rec.Body)
	}
	provider.mu.Lock()
	total := 0
	for _, count := range provider.calls {
		total += count
	}
	provider.mu.Unlock()
	if total == 0 || total > maxDependencyLookups {
		t.Fatalf("metadata lookups = %d, want 1..%d", total, maxDependencyLookups)
	}
}

func TestMCPDependencyTools(t *testing.T) {
	api := newDepTestAPI(t)
	api.provider.prs["acme/web#10"] = depFixture{state: "OPEN"}
	api.provider.prs["acme/api#20"] = depFixture{state: "OPEN"}

	out, isErr := callTool(t, api.server.mcp, "add_dependency", map[string]any{
		"repo": "acme/web", "number": 10, "upstreamRepo": "acme/api", "upstreamNumber": 20,
		"rationale": "API first", "source": "harness",
	})
	if isErr {
		t.Fatalf("add_dependency error = %v", out)
	}
	deps := out["dependencies"].([]any)
	if len(deps) != 1 || deps[0].(map[string]any)["state"] != "open" {
		t.Fatalf("add_dependency = %v", out)
	}
	out, isErr = callTool(t, api.server.mcp, "list_dependencies", map[string]any{
		"repo": "acme/web", "number": 10,
	})
	if isErr || len(out["dependencies"].([]any)) != 1 {
		t.Fatalf("list_dependencies = %v (isErr %v)", out, isErr)
	}
	out, isErr = callTool(t, api.server.mcp, "add_dependency", map[string]any{
		"repo": "acme/api", "number": 20, "upstreamRepo": "acme/web", "upstreamNumber": 10,
	})
	if !isErr || toolErrorCode(t, out) != prdependencies.CodeCycle {
		t.Fatalf("reciprocal add_dependency = %v (isErr %v)", out, isErr)
	}
	out, isErr = callTool(t, api.server.mcp, "remove_dependency", map[string]any{
		"repo": "acme/web", "number": 10, "upstreamRepo": "acme/api", "upstreamNumber": 20,
	})
	if isErr || len(out["dependencies"].([]any)) != 0 {
		t.Fatalf("remove_dependency = %v (isErr %v)", out, isErr)
	}
	out, isErr = callTool(t, api.server.mcp, "add_dependency", map[string]any{
		"repo": "acme/web", "number": 10, "upstreamRepo": "other/repo", "upstreamNumber": 20,
	})
	if !isErr || toolErrorCode(t, out) != "repo_not_tracked" {
		t.Fatalf("untracked add_dependency = %v (isErr %v)", out, isErr)
	}
}
