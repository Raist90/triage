package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/Raist90/triage/backend/internal/cache"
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
	key, err := cache.Key("github", prCommitsRoute, vars)
	if err != nil {
		return s.fetchPRCommits(ctx, owner, repo, number, headSHA)
	}

	if !refresh {
		if entry, ok := s.cache.Get(key, s.cfg.Cache.GraphQL); ok {
			var cached github.PRCommits
			if err := json.Unmarshal(entry.Body, &cached); err == nil &&
				strings.EqualFold(cached.HeadSHA, headSHA) {
				cached.HeadSHA = headSHA
				if cached.Commits == nil {
					cached.Commits = []github.PRCommit{}
				}
				return cached, nil
			}
		}
	}

	result, err := s.fetchPRCommits(ctx, owner, repo, number, headSHA)
	if err != nil {
		return github.PRCommits{}, err
	}

	// Cache under the head GitHub actually returned, never under a head it has
	// already moved away from.
	storeVars := prCommitsVars{Owner: owner, Repo: repo, Number: number, HeadSHA: result.HeadSHA}
	storeKey, err := cache.Key("github", prCommitsRoute, storeVars)
	if err == nil {
		if body, err := json.Marshal(result); err == nil {
			if err := s.cache.Put(storeKey, cache.Entry{Body: body}); err != nil {
				s.logger.Warn("cache write failed", "err", err)
			}
		}
	}
	return result, nil
}

func (s *Server) fetchPRCommits(ctx context.Context, owner, repo string, number int, expectedHead string) (github.PRCommits, error) {
	fetched, err := s.github.ListPRCommits(ctx, owner, repo, number)
	if err != nil {
		return github.PRCommits{}, err
	}
	if fetched.HeadSHA == "" {
		fetched.HeadSHA = expectedHead
	}
	if fetched.Commits == nil {
		fetched.Commits = []github.PRCommit{}
	}
	return fetched, nil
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
