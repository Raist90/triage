package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/Raist90/triage/backend/internal/github"
)

type prListInput struct {
	Tab     string `query:"tab" doc:"mine, review, or all"`
	Repo    string `query:"repo" pattern:"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$" doc:"Limit the list to one owner/name repo"`
	Refresh bool   `query:"refresh" doc:"Bypass the cached response"`
}

type prDetailInput struct {
	PRPath
	Refresh bool `query:"refresh" doc:"Bypass the cached head and diff"`
}

type diffInput struct {
	PRPath
	Refresh bool `query:"refresh" doc:"Bypass the cached head and diff"`
}

// listPRs loads one tab through the shared provider cache. It is reused by the
// HTTP route and the MCP list_prs tool.
func (s *Server) listPRs(ctx context.Context, tab, repo string, refresh bool) (github.ListResult, error) {
	if !github.ValidateTab(tab) {
		return github.ListResult{}, errorf(http.StatusBadRequest, codeBadRequest, "tab must be one of mine, review, all")
	}

	repos := make([]string, 0, len(s.cfg.Repos))
	if repo != "" {
		repos = append(repos, repo)
	} else {
		for _, tracked := range s.cfg.Repos {
			repos = append(repos, tracked.Owner+"/"+tracked.Name)
		}
	}

	vars := listVars{Tab: tab, Repo: repo, Repos: repos}

	var result github.ListResult
	err := s.loadCached(prListRoute, vars, s.cfg.Cache.GraphQL, refresh, &result, func() error {
		fetched, err := s.github.ListPRs(ctx, tab, repo, repos)
		if err != nil {
			return err
		}
		result = fetched
		return nil
	})
	if err != nil {
		return github.ListResult{}, err
	}
	return result, nil
}

// getPRs serves GET /prs?tab=mine&repo=owner/name&refresh=1.
func (s *Server) getPRs(ctx context.Context, in *prListInput) (*prListOutput, error) {
	result, err := s.listPRs(ctx, in.Tab, in.Repo, in.Refresh)
	if err != nil {
		if _, ok := err.(*apiError); ok {
			return nil, err
		}
		return nil, s.providerError(err)
	}
	body := prListResponse{ListResult: result}
	if in.Tab == github.TabMine {
		body.OwnerSummaries = s.ownerSummaries(result)
	}
	body.Dependencies = s.listDependencies(ctx, result, in.Refresh)
	return &prListOutput{Body: body}, nil
}

// prMetadata reads PR detail through the same cache as the detail route.
func (s *Server) prMetadata(ctx context.Context, owner, repo string, number int, refresh bool) (github.PR, error) {
	vars := prVars{Owner: owner, Repo: repo, Number: number}

	var pr github.PR
	err := s.loadCached(prDetailRoute, vars, s.cfg.Cache.GraphQL, refresh, &pr, func() error {
		fetched, err := s.github.GetPR(ctx, owner, repo, number)
		if err != nil {
			return err
		}
		pr = fetched
		return nil
	})
	return pr, err
}

// getPR serves GET /pr/{owner}/{repo}/{number}.
func (s *Server) getPR(ctx context.Context, in *prDetailInput) (*prDetailOutput, error) {
	pr, err := s.prMetadata(ctx, in.Owner, in.Repo, in.Number, in.Refresh)
	if err != nil {
		return nil, s.providerError(err)
	}
	owner, repo := in.Owner, in.Repo
	var status *checkpointStatus
	if tracked, ok := s.findRepo(owner, repo); ok {
		owner, repo = tracked.Owner, tracked.Name
		if pr.State == "open" && pr.ViewerLogin != "" && strings.EqualFold(pr.ViewerLogin, pr.Author) {
			current := s.checkpointStatus(keyFor(tracked, in.Number, pr.ViewerLogin), pr)
			status = &current
		}
	}
	dependencies, err := s.dependencyViews(ctx, owner, repo, in.Number, nil, in.Refresh)
	if err != nil {
		s.logger.Warn("dependency read failed", "repo", owner+"/"+repo, "number", in.Number, "err", err)
		dependencies = []PRDependency{}
	}
	return &prDetailOutput{Body: prDetailResponse{PR: pr, Context: s.contextEntries(owner, repo, in.Number), Dependencies: dependencies, OwnerCheckpoint: status}}, nil
}

// getPRDiff serves GET /pr/{owner}/{repo}/{number}/diff.
func (s *Server) getPRDiff(ctx context.Context, in *diffInput) (*diffOutput, error) {
	// The diff belongs to one commit, so the head must be resolved first. A
	// manual refresh re-reads it instead of trusting the detail cache.
	pr, err := s.prMetadata(ctx, in.Owner, in.Repo, in.Number, in.Refresh)
	if err != nil {
		return nil, s.providerError(err)
	}
	if pr.HeadSHA == "" {
		return nil, errorf(http.StatusBadGateway, codeGitHub, "GitHub did not report the head commit")
	}
	body, err := s.loadDiff(ctx, in.Owner, in.Repo, in.Number, pr, in.Refresh)
	if err != nil {
		return nil, s.providerError(err)
	}
	response := buildDiffResponse(ctx, body, pr.HeadSHA)
	response.BaseSHA = pr.BaseSHA
	response.BaseBranch = pr.BaseBranch
	return &diffOutput{Body: response}, nil
}
