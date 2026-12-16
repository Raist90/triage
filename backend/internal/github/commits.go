package github

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

const (
	commitsPageSize  = 100
	maxPRCommits     = 500
	maxCommitTitle   = 120
	commitDiffAccept = "application/vnd.github.diff"
)

// PRCommit is one commit on a pull request, in GitHub's oldest-to-newest order.
type PRCommit struct {
	SHA         string `json:"sha"`
	Title       string `json:"title"`
	Author      string `json:"author"`
	CommittedAt string `json:"committedAt"`
}

// PRCommits is the bounded commit list for one pull request head.
type PRCommits struct {
	HeadSHA   string     `json:"headSHA"`
	Commits   []PRCommit `json:"commits"`
	Truncated bool       `json:"truncated,omitempty" doc:"True when the PR has more commits than the cap"`
}

type commitPayload struct {
	SHA    string `json:"sha"`
	Commit struct {
		Message string `json:"message"`
		Author  struct {
			Name string `json:"name"`
			Date string `json:"date"`
		} `json:"author"`
	} `json:"commit"`
	Author *struct {
		Login string `json:"login"`
	} `json:"author"`
}

// ListPRCommits returns up to maxPRCommits commits for a pull request, newest
// last (GitHub's oldest-to-newest order). When a PR has more commits than the
// cap, the newest maxPRCommits are kept so the head commit is always included.
// GitHub's commit list endpoint omits additions and deletions, so rows carry
// identity and the first message line only.
func (c *Client) ListPRCommits(ctx context.Context, owner, repo string, number int) (PRCommits, error) {
	firstPage, link, err := c.fetchCommitPage(ctx, owner, repo, number, 1)
	if err != nil {
		return PRCommits{}, err
	}
	if len(firstPage) == 0 {
		return PRCommits{Commits: []PRCommit{}}, nil
	}

	var fetched []commitPayload
	truncated := false
	lastPage := linkedLastPage(link)
	if lastPage > 1 {
		// A full page of commits is 100 items, so keeping the last 500 can
		// span six pages when the final page is partial.
		windowPages := maxPRCommits/commitsPageSize + 1
		startPage := lastPage - windowPages + 1
		if startPage < 1 {
			startPage = 1
		}
		truncated = lastPage > maxPRCommits/commitsPageSize
		for page := startPage; page <= lastPage; page++ {
			if page == 1 {
				fetched = append(fetched, firstPage...)
				continue
			}
			raw, _, err := c.fetchCommitPage(ctx, owner, repo, number, page)
			if err != nil {
				return PRCommits{}, err
			}
			fetched = append(fetched, raw...)
		}
	} else if lastPage == 1 || len(firstPage) < commitsPageSize {
		fetched = firstPage
	} else {
		// Without a Link header, walk until a short or empty page so the head
		// commit is reached even on very long PRs. Trim as we go to keep only
		// the newest window in memory.
		fetched = append(fetched, firstPage...)
		if len(fetched) > maxPRCommits {
			fetched = fetched[len(fetched)-maxPRCommits:]
			truncated = true
		}
		for page := 2; ; page++ {
			raw, _, err := c.fetchCommitPage(ctx, owner, repo, number, page)
			if err != nil {
				return PRCommits{}, err
			}
			if len(raw) == 0 {
				break
			}
			fetched = append(fetched, raw...)
			if len(fetched) > maxPRCommits {
				fetched = fetched[len(fetched)-maxPRCommits:]
				truncated = true
			}
			if len(raw) < commitsPageSize {
				break
			}
		}
	}

	if len(fetched) > maxPRCommits {
		fetched = fetched[len(fetched)-maxPRCommits:]
		truncated = true
	}
	commits := make([]PRCommit, 0, len(fetched))
	for _, item := range fetched {
		commits = append(commits, item.toPRCommit())
	}
	return PRCommits{Commits: commits, Truncated: truncated}, nil
}

func (c *Client) fetchCommitPage(ctx context.Context, owner, repo string, number, page int) ([]commitPayload, string, error) {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/commits?per_page=%d&page=%d",
		url.PathEscape(owner), url.PathEscape(repo), number, commitsPageSize, page)
	var raw []commitPayload
	headers, err := c.doJSONWithHeaders(ctx, http.MethodGet, path, nil, &raw)
	if err != nil {
		return nil, "", err
	}
	return raw, headers.Get("Link"), nil
}

// linkedLastPage returns the page number in a GitHub Link header's rel="last"
// entry, or 0 when the header has no last link.
func linkedLastPage(link string) int {
	for _, part := range strings.Split(link, ",") {
		sections := strings.Split(part, ";")
		if len(sections) < 2 {
			continue
		}
		rel := ""
		for _, param := range sections[1:] {
			key, value, ok := strings.Cut(strings.TrimSpace(param), "=")
			if ok && strings.EqualFold(strings.TrimSpace(key), "rel") {
				rel = strings.Trim(strings.TrimSpace(value), `"`)
			}
		}
		if rel != "last" {
			continue
		}
		target := strings.Trim(strings.TrimSpace(sections[0]), "<>")
		parsed, err := url.Parse(target)
		if err != nil {
			continue
		}
		page, err := strconv.Atoi(parsed.Query().Get("page"))
		if err == nil && page > 0 {
			return page
		}
	}
	return 0
}

func (p commitPayload) toPRCommit() PRCommit {
	author := ""
	if p.Author != nil {
		author = strings.TrimSpace(p.Author.Login)
	}
	if author == "" {
		author = strings.TrimSpace(p.Commit.Author.Name)
	}
	return PRCommit{
		SHA:         p.SHA,
		Title:       commitTitle(p.Commit.Message, p.SHA),
		Author:      author,
		CommittedAt: p.Commit.Author.Date,
	}
}

func commitTitle(message, sha string) string {
	for _, line := range strings.Split(strings.ReplaceAll(message, "\r\n", "\n"), "\n") {
		title := strings.TrimSpace(line)
		if title == "" {
			continue
		}
		runes := []rune(title)
		if len(runes) > maxCommitTitle {
			return string(runes[:maxCommitTitle]) + "…"
		}
		return title
	}
	if len(sha) > 7 {
		return sha[:7]
	}
	return sha
}

// CommitDiff fetches one commit's unified diff against its first parent. When
// etag is non-empty it is sent as If-None-Match.
func (c *Client) CommitDiff(ctx context.Context, owner, repo, sha, etag string) (DiffResult, error) {
	endpoint := fmt.Sprintf("%s/repos/%s/%s/commits/%s",
		c.web.baseURL, url.PathEscape(owner), url.PathEscape(repo), url.PathEscape(sha))
	return c.fetchDiff(ctx, endpoint, commitDiffAccept, etag, "commit not found")
}
