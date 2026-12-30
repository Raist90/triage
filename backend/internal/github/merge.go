package github

import (
	"context"
	"errors"
	"strings"

	"github.com/Raist90/triage/backend/internal/gql"
)

// PRBase returns a pull request's base branch and the repository's default
// branch.
func (c *Client) PRBase(ctx context.Context, owner, repo string, number int) (string, string, error) {
	if !c.Configured() {
		return "", "", &gql.APIError{Message: "GitHub is not configured"}
	}

	vars := struct {
		Owner  string `json:"owner"`
		Name   string `json:"name"`
		Number int    `json:"number"`
	}{Owner: owner, Name: repo, Number: number}

	var data struct {
		Repository struct {
			DefaultBranchRef struct {
				Name string `json:"name"`
			} `json:"defaultBranchRef"`
			PullRequest *struct {
				BaseRefName string `json:"baseRefName"`
			} `json:"pullRequest"`
		} `json:"repository"`
	}
	if err := c.gql.Do(ctx, prBaseQuery, vars, &data); err != nil {
		var apiErr *gql.APIError
		if errors.As(err, &apiErr) {
			for _, fieldErr := range apiErr.Errors {
				if fieldErr.Type == "NOT_FOUND" {
					return "", "", &gql.APIError{Status: 404, Message: "pull request not found"}
				}
			}
		}
		return "", "", err
	}
	if data.Repository.PullRequest == nil {
		return "", "", &gql.APIError{Status: 404, Message: "pull request not found"}
	}
	return data.Repository.PullRequest.BaseRefName, data.Repository.DefaultBranchRef.Name, nil
}

// MergedHeadBranch returns the merged pull request whose head branch is
// branch, if one exists in repo.
func (c *Client) MergedHeadBranch(ctx context.Context, owner, repo, branch string) (int, bool, error) {
	if !c.Configured() {
		return 0, false, &gql.APIError{Message: "GitHub is not configured"}
	}

	vars := struct {
		Owner  string `json:"owner"`
		Name   string `json:"name"`
		Branch string `json:"branch"`
	}{Owner: owner, Name: repo, Branch: branch}

	var data struct {
		Repository struct {
			PullRequests struct {
				Nodes []struct {
					Number              int    `json:"number"`
					MergedAt            string `json:"mergedAt"`
					HeadRepositoryOwner struct {
						Login string `json:"login"`
					} `json:"headRepositoryOwner"`
				} `json:"nodes"`
			} `json:"pullRequests"`
		} `json:"repository"`
	}
	if err := c.gql.Do(ctx, mergedHeadBranchQuery, vars, &data); err != nil {
		return 0, false, err
	}
	for _, pull := range data.Repository.PullRequests.Nodes {
		if pull.MergedAt == "" {
			continue
		}
		if !strings.EqualFold(pull.HeadRepositoryOwner.Login, owner) {
			continue
		}
		return pull.Number, true, nil
	}
	return 0, false, nil
}
