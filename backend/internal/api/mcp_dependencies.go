package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/prdependencies"
)

type dependencyArgs struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
}

func (s *Server) mcpListDependencies(ctx context.Context, raw json.RawMessage) (any, error) {
	var args dependencyArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid list_dependencies arguments")
	}
	tracked, err := s.trackedRepo(args.Repo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.Number); err != nil {
		return nil, err
	}
	if s.dependencies == nil {
		return nil, mcp.Errorf("internal_error", "dependency store is not configured")
	}
	views, err := s.dependencyViews(ctx, tracked.Owner, tracked.Name, args.Number, nil, false)
	if err != nil {
		return nil, dependencyToolError(err)
	}
	return dependencyListResponse{Dependencies: views}, nil
}

type addDependencyArgs struct {
	Repo           string `json:"repo"`
	Number         int    `json:"number"`
	UpstreamRepo   string `json:"upstreamRepo"`
	UpstreamNumber int    `json:"upstreamNumber"`
	Rationale      string `json:"rationale"`
	Source         string `json:"source"`
}

func (s *Server) mcpAddDependency(ctx context.Context, raw json.RawMessage) (any, error) {
	var args addDependencyArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid add_dependency arguments")
	}
	down, err := s.trackedRepo(args.Repo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.Number); err != nil {
		return nil, err
	}
	up, err := s.trackedRepo(args.UpstreamRepo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.UpstreamNumber); err != nil {
		return nil, err
	}
	if s.dependencies == nil {
		return nil, mcp.Errorf("internal_error", "dependency store is not configured")
	}
	if s.github == nil {
		return nil, mcp.Errorf("github_error", "GitHub is not configured")
	}
	if _, err := s.prMetadata(ctx, down.Owner, down.Name, args.Number, false); err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	if _, err := s.prMetadata(ctx, up.Owner, up.Name, args.UpstreamNumber, false); err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	_, _, err = s.dependencies.Add(
		prdependencies.Ref{Owner: down.Owner, Repo: down.Name, Number: args.Number},
		prdependencies.Ref{Owner: up.Owner, Repo: up.Name, Number: args.UpstreamNumber},
		prdependencies.Input{Rationale: args.Rationale, Source: args.Source},
	)
	if err != nil {
		return nil, dependencyToolError(err)
	}
	views, err := s.dependencyViews(ctx, down.Owner, down.Name, args.Number, nil, false)
	if err != nil {
		return nil, dependencyToolError(err)
	}
	return dependencyListResponse{Dependencies: views}, nil
}

type removeDependencyArgs struct {
	Repo           string `json:"repo"`
	Number         int    `json:"number"`
	UpstreamRepo   string `json:"upstreamRepo"`
	UpstreamNumber int    `json:"upstreamNumber"`
}

func (s *Server) mcpRemoveDependency(ctx context.Context, raw json.RawMessage) (any, error) {
	var args removeDependencyArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid remove_dependency arguments")
	}
	down, err := s.trackedRepo(args.Repo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.Number); err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.UpstreamNumber); err != nil {
		return nil, err
	}
	upOwner, upRepo := splitRepoName(args.UpstreamRepo)
	if upOwner == "" || upRepo == "" {
		return nil, mcp.Errorf("invalid_input", "upstreamRepo must be owner/name")
	}
	if s.dependencies == nil {
		return nil, mcp.Errorf("internal_error", "dependency store is not configured")
	}
	err = s.dependencies.Remove(
		prdependencies.Ref{Owner: down.Owner, Repo: down.Name, Number: args.Number},
		prdependencies.Ref{Owner: upOwner, Repo: upRepo, Number: args.UpstreamNumber},
	)
	if err != nil {
		return nil, dependencyToolError(err)
	}
	views, err := s.dependencyViews(ctx, down.Owner, down.Name, args.Number, nil, false)
	if err != nil {
		return nil, dependencyToolError(err)
	}
	return map[string]any{
		"removed": map[string]any{
			"repo":   strings.TrimSpace(args.UpstreamRepo),
			"number": args.UpstreamNumber,
		},
		"dependencies": views,
	}, nil
}

func dependencyToolError(err error) error {
	var storeErr *prdependencies.Error
	if errors.As(err, &storeErr) {
		return &mcp.Error{Code: storeErr.Code, Message: storeErr.Message}
	}
	return &mcp.Error{Code: "internal_error", Message: fmt.Sprintf("dependency store failed: %v", err)}
}
