package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/Raist90/triage/backend/internal/github"
)

type prCommitsInput struct {
	PRPath
	Refresh bool `query:"refresh" doc:"Bypass the cached commit list"`
}

type prCommitDiffInput struct {
	PRPath
	SHA     string `path:"sha" pattern:"^[0-9a-fA-F]{40}$" doc:"Full commit SHA from the PR commit list"`
	Refresh bool   `query:"refresh" doc:"Bypass the cached commit diff"`
}

// loadPRCommits reads one head's commit list through the cache. The head is in
// the key, so an old list can never answer for a new head.
func (s *Server) loadPRCommits(ctx context.Context, owner, repo string, number int, headSHA string, refresh bool) (github.PRCommits, error) {
	vars := prCommitsVars{Owner: owner, Repo: repo, Number: number, HeadSHA: headSHA}
	var result github.PRCommits
	err := s.loadCached(prCommitsRoute, vars, s.cfg.Cache.GraphQL, refresh, &result, func() error {
		fetched, err := s.github.ListPRCommits(ctx, owner, repo, number)
		if err != nil {
			return err
		}
		result = fetched
		return nil
	})
	if err != nil {
		return github.PRCommits{}, err
	}
	result.HeadSHA = headSHA
	if result.Commits == nil {
		result.Commits = []github.PRCommit{}
	}
	return result, nil
}

// getPRCommits serves GET /pr/{owner}/{repo}/{number}/commits.
func (s *Server) getPRCommits(ctx context.Context, in *prCommitsInput) (*commitsOutput, error) {
	pr, err := s.prMetadata(ctx, in.Owner, in.Repo, in.Number, in.Refresh)
	if err != nil {
		return nil, s.providerError(err)
	}
	if pr.HeadSHA == "" {
		return nil, errorf(http.StatusBadGateway, codeGitHub, "GitHub did not report the head commit")
	}
	commits, err := s.loadPRCommits(ctx, in.Owner, in.Repo, in.Number, pr.HeadSHA, in.Refresh)
	if err != nil {
		return nil, s.providerError(err)
	}
	return &commitsOutput{Body: commitsResponse{
		HeadSHA:   commits.HeadSHA,
		Commits:   commits.Commits,
		Truncated: commits.Truncated,
	}}, nil
}

// getPRCommitDiff serves GET /pr/{owner}/{repo}/{number}/commits/{sha}. Only a
// SHA the PR's own commit list returned is accepted.
func (s *Server) getPRCommitDiff(ctx context.Context, in *prCommitDiffInput) (*commitDiffOutput, error) {
	pr, err := s.prMetadata(ctx, in.Owner, in.Repo, in.Number, in.Refresh)
	if err != nil {
		return nil, s.providerError(err)
	}
	if pr.HeadSHA == "" {
		return nil, errorf(http.StatusBadGateway, codeGitHub, "GitHub did not report the head commit")
	}
	commits, err := s.loadPRCommits(ctx, in.Owner, in.Repo, in.Number, pr.HeadSHA, in.Refresh)
	if err != nil {
		return nil, s.providerError(err)
	}
	sha := strings.ToLower(in.SHA)
	found := false
	for _, commit := range commits.Commits {
		if commit.SHA == sha {
			found = true
			break
		}
	}
	if !found {
		return nil, errorf(http.StatusNotFound, codeNotFound, "commit is not part of this pull request")
	}

	body, err := s.loadCommitDiff(ctx, in.Owner, in.Repo, sha, in.Refresh)
	if err != nil {
		return nil, s.providerError(err)
	}
	files := diff.Parse(body)
	if files == nil {
		files = []diff.File{}
	}
	annotateDiffFiles(files)
	additions, deletions := 0, 0
	for index := range files {
		files[index].Review = nil
		additions += files[index].Additions
		deletions += files[index].Deletions
	}
	return &commitDiffOutput{Body: commitDiffResponse{
		SHA:       sha,
		Files:     files,
		Additions: additions,
		Deletions: deletions,
	}}, nil
}
