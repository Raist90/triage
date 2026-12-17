package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/Raist90/triage/backend/internal/gql"
)

const (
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

type commitAuthor struct {
	Name string `json:"name"`
	User *struct {
		Login string `json:"login"`
	} `json:"user"`
}

type commitNode struct {
	Oid           string        `json:"oid"`
	Message       string        `json:"message"`
	CommittedDate string        `json:"committedDate"`
	Author        *commitAuthor `json:"author"`
}

type prCommitsConnection struct {
	TotalCount int `json:"totalCount"`
	PageInfo   struct {
		HasPreviousPage bool   `json:"hasPreviousPage"`
		StartCursor     string `json:"startCursor"`
	} `json:"pageInfo"`
	Nodes []struct {
		Commit commitNode `json:"commit"`
	} `json:"nodes"`
}

// ListPRCommits returns up to maxPRCommits commits for a pull request, newest
// last (GitHub's oldest-to-newest order). It pages backwards from the head and
// keeps the newest maxPRCommits, so the head commit is always included.
func (c *Client) ListPRCommits(ctx context.Context, owner, repo string, number int) (PRCommits, error) {
	if !c.Configured() {
		return PRCommits{}, &gql.APIError{Message: "GitHub is not configured"}
	}

	commits := make([]PRCommit, 0)
	truncated := false
	before := ""
	headSHA := ""
	for {
		vars := struct {
			Owner  string  `json:"owner"`
			Name   string  `json:"name"`
			Number int     `json:"number"`
			Before *string `json:"before"`
		}{Owner: owner, Name: repo, Number: number}
		if before != "" {
			vars.Before = &before
		}

		var data struct {
			Repository struct {
				PullRequest *struct {
					HeadRefOid string              `json:"headRefOid"`
					Commits    prCommitsConnection `json:"commits"`
				} `json:"pullRequest"`
			} `json:"repository"`
		}
		if err := c.gql.Do(ctx, prCommitsQuery, vars, &data); err != nil {
			var apiErr *gql.APIError
			if errors.As(err, &apiErr) {
				for _, fieldErr := range apiErr.Errors {
					if fieldErr.Type == "NOT_FOUND" {
						return PRCommits{}, &gql.APIError{Status: 404, Message: "pull request not found"}
					}
				}
			}
			return PRCommits{}, err
		}
		if data.Repository.PullRequest == nil {
			return PRCommits{}, &gql.APIError{Status: 404, Message: "pull request not found"}
		}

		pageHead := strings.ToLower(strings.TrimSpace(data.Repository.PullRequest.HeadRefOid))
		if headSHA == "" {
			headSHA = pageHead
		} else if pageHead != "" && pageHead != headSHA {
			return PRCommits{}, &gql.APIError{Status: http.StatusConflict, Message: "pull request head changed while loading commits"}
		}

		conn := data.Repository.PullRequest.Commits
		page := make([]PRCommit, 0, len(conn.Nodes))
		for _, node := range conn.Nodes {
			page = append(page, node.Commit.toPRCommit())
		}
		// Pages arrive newest first, so older pages go in front.
		commits = append(page, commits...)

		if conn.TotalCount > maxPRCommits {
			truncated = true
		}
		if len(commits) >= maxPRCommits {
			commits = commits[len(commits)-maxPRCommits:]
			truncated = truncated || conn.PageInfo.HasPreviousPage
			break
		}
		if !conn.PageInfo.HasPreviousPage || conn.PageInfo.StartCursor == "" {
			break
		}
		before = conn.PageInfo.StartCursor
	}
	return PRCommits{HeadSHA: headSHA, Commits: commits, Truncated: truncated}, nil
}

func (n commitNode) toPRCommit() PRCommit {
	sha := strings.ToLower(strings.TrimSpace(n.Oid))
	author := ""
	if n.Author != nil {
		if n.Author.User != nil {
			author = strings.TrimSpace(n.Author.User.Login)
		}
		if author == "" {
			author = strings.TrimSpace(n.Author.Name)
		}
	}
	return PRCommit{
		SHA:         sha,
		Title:       commitTitle(n.Message, sha),
		Author:      author,
		CommittedAt: n.CommittedDate,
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
