package github

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

const (
	commitsPageSize  = 100
	maxCommitPages   = 10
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

// ListPRCommits returns up to maxPRCommits commits for a pull request, oldest
// first. GitHub's commit list endpoint omits additions and deletions, so rows
// carry identity and the first message line only.
func (c *Client) ListPRCommits(ctx context.Context, owner, repo string, number int) (PRCommits, error) {
	commits := make([]PRCommit, 0)
	truncated := false
	for page := 1; page <= maxCommitPages; page++ {
		path := fmt.Sprintf("/repos/%s/%s/pulls/%d/commits?per_page=%d&page=%d",
			url.PathEscape(owner), url.PathEscape(repo), number, commitsPageSize, page)

		var raw []commitPayload
		if err := c.doJSON(ctx, http.MethodGet, path, nil, &raw); err != nil {
			return PRCommits{}, err
		}
		if len(raw) == 0 {
			break
		}
		remaining := maxPRCommits - len(commits)
		if remaining == 0 {
			truncated = true
			break
		}
		if len(raw) > remaining {
			raw = raw[:remaining]
			truncated = true
		}
		for _, item := range raw {
			commits = append(commits, item.toPRCommit())
		}
		if truncated {
			break
		}
		if len(raw) < commitsPageSize {
			break
		}
	}
	return PRCommits{Commits: commits, Truncated: truncated}, nil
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
