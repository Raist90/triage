package github

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"

	"github.com/Raist90/triage/backend/internal/gql"
)

// listConcurrency bounds in-flight repo requests for one list. Config is
// small, so the bound only stops a large config from opening a burst.
const listConcurrency = 6
const ownerPageLimit = 5

// ListPRs searches repos concurrently, with one request per repo in flight.
// My PRs fetches bounded pages and reports incomplete repos.
func (c *Client) ListPRs(ctx context.Context, tab, repo string, repos []string) (ListResult, error) {
	if !c.Configured() {
		return ListResult{}, &gql.APIError{Message: "GitHub is not configured"}
	}
	if len(repos) == 0 {
		return ListResult{PRs: []PR{}}, nil
	}

	type repoResult struct {
		viewer   Viewer
		prs      []PR
		coverage string
		err      error
	}
	type indexedResult struct {
		index int
		repoResult
	}

	var wg sync.WaitGroup
	results := make(chan indexedResult, len(repos))
	sem := make(chan struct{}, listConcurrency)
	for index, name := range repos {
		wg.Add(1)
		go func(index int, name string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			viewer, prs, coverage, err := c.listRepoPages(ctx, tab, name)
			results <- indexedResult{index: index, repoResult: repoResult{viewer: viewer, prs: prs, coverage: coverage, err: err}}
		}(index, name)
	}
	wg.Wait()
	close(results)

	ordered := make([]repoResult, len(repos))
	for item := range results {
		ordered[item.index] = item.repoResult
	}

	result := ListResult{PRs: []PR{}}
	var firstError error
	successes := 0
	for index, item := range ordered {
		if item.err != nil {
			if tab != TabMine {
				return ListResult{}, item.err
			}
			if firstError == nil {
				firstError = item.err
			}
		} else {
			successes++
		}
		if item.coverage != "" {
			result.IncompleteRepos = append(result.IncompleteRepos, RepoCoverage{Repo: repos[index], Status: item.coverage})
		}
		if result.Viewer.Login == "" {
			result.Viewer = item.viewer
		}
		for _, pr := range item.prs {
			if repo != "" && !strings.EqualFold(pr.Repo, repo) {
				continue
			}
			result.PRs = append(result.PRs, pr)
		}
	}
	if successes == 0 && result.Viewer.Login == "" && firstError != nil {
		return ListResult{}, firstError
	}
	if err := ctx.Err(); err != nil {
		return ListResult{}, err
	}
	return result, nil
}

func (c *Client) listRepoPages(ctx context.Context, tab, repo string) (Viewer, []PR, string, error) {
	var viewer Viewer
	var prs []PR
	cursor := ""
	seen := map[int]bool{}
	for page := 0; page < ownerPageLimit; page++ {
		identity, rows, info, err := c.listRepo(ctx, tab, repo, cursor)
		if err != nil {
			return viewer, prs, "failed", err
		}
		viewer = identity
		for _, pr := range rows {
			if !seen[pr.Number] {
				seen[pr.Number] = true
				prs = append(prs, pr)
			}
		}
		if tab != TabMine || !info.HasNextPage {
			return viewer, prs, "", nil
		}
		if info.EndCursor == "" || cursor == info.EndCursor {
			break
		}
		cursor = info.EndCursor
	}
	return viewer, prs, "capped", nil
}

// listRepo fetches and decodes one repo's search. It retries a provider 5xx
// once: GitHub's gateway answers 502 when a search runs long, and a second
// attempt usually lands after the first has warmed it.
func (c *Client) listRepo(ctx context.Context, tab, repo, cursor string) (Viewer, []PR, searchPageInfo, error) {
	query, err := buildRepoPageQuery(tab, repo, cursor)
	if err != nil {
		return Viewer{}, nil, searchPageInfo{}, &gql.APIError{Message: "could not build query"}
	}

	var data map[string]json.RawMessage
	for attempt := 0; ; attempt++ {
		err = c.gql.Do(ctx, query, nil, &data)
		if err == nil {
			break
		}
		var apiErr *gql.APIError
		if attempt == 0 && errors.As(err, &apiErr) && apiErr.Status >= 500 {
			continue
		}
		return Viewer{}, nil, searchPageInfo{}, err
	}

	var viewer Viewer
	if raw, ok := data["viewer"]; ok {
		_ = json.Unmarshal(raw, &viewer)
	}

	raw, ok := data["r0"]
	if !ok {
		return Viewer{}, nil, searchPageInfo{}, &gql.APIError{Message: "provider returned no search results field"}
	}
	var search searchResult
	if err := json.Unmarshal(raw, &search); err != nil {
		return Viewer{}, nil, searchPageInfo{}, &gql.APIError{Message: "provider returned unexpected data"}
	}

	prs := make([]PR, 0, len(search.Nodes))
	for _, node := range search.Nodes {
		if node.Typename != "PullRequest" {
			continue
		}
		pr := node.toPR()
		pr.ReviewRequested = node.requestedViewer(viewer.Login)
		prs = append(prs, pr)
	}
	return viewer, prs, search.PageInfo, nil
}

// searchResult is the decoded shape of the search field.
type searchResult struct {
	Nodes    []prNode       `json:"nodes"`
	PageInfo searchPageInfo `json:"pageInfo"`
}

type searchPageInfo struct {
	HasNextPage bool   `json:"hasNextPage"`
	EndCursor   string `json:"endCursor"`
}

// buildRepoQuery emits the search for one repo. Repo names come from config,
// so they are quoted as GraphQL string literals rather than concatenated raw.
func buildRepoQuery(tab, repo string) (string, error) {
	return buildRepoPageQuery(tab, repo, "")
}

func buildRepoPageQuery(tab, repo, cursor string) (string, error) {
	terms, err := searchTerms(tab, repo)
	if err != nil {
		return "", err
	}
	after := ""
	if cursor != "" {
		after = ", after: " + strconv.Quote(cursor)
	}
	return fmt.Sprintf("query {\n  viewer { login name }\n  r0: search(query: %s, type: ISSUE, first: %d%s) {\n    pageInfo { hasNextPage endCursor }\n    nodes {\n      __typename\n      ... on PullRequest {\n%s      }\n    }\n  }\n}\n",
		strconv.Quote(terms), searchPageSize, after, listFields), nil
}

// searchTerms maps a tab to GitHub search qualifiers.
func searchTerms(tab, repo string) (string, error) {
	if repo == "" {
		return "", errors.New("repo is empty")
	}
	terms := []string{"is:pr", "is:open", "repo:" + repo}
	switch tab {
	case TabMine:
		terms = append(terms, "author:@me")
	case TabReview:
		terms = append(terms, "review-requested:@me")
	case TabAll:
	default:
		return "", fmt.Errorf("unknown tab %q", tab)
	}
	return strings.Join(terms, " "), nil
}
