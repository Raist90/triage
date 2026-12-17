package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/contextstore"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/review"
)

// trackedRepo validates that repo names a repository in config.Config.Repos.
func (s *Server) trackedRepo(raw string) (config.Repo, error) {
	value := strings.TrimSpace(raw)
	parts := strings.Split(value, "/")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return config.Repo{}, mcp.Errorf("invalid_input", "repo must be owner/name")
	}
	tracked, ok := s.findRepo(parts[0], parts[1])
	if !ok {
		return config.Repo{}, mcp.Errorf("repo_not_tracked", "repository %s is not tracked in Triage config", value)
	}
	return tracked, nil
}

func (s *Server) requireNumber(number int) error {
	if number <= 0 {
		return mcp.Errorf("invalid_input", "number must be a positive integer")
	}
	return nil
}

// contextEntries reads stored context for display. A store failure degrades to
// an empty slice; context is additive to the PR detail response.
func (s *Server) contextEntries(owner, repo string, number int) []contextstore.Entry {
	entries, err := s.loadContextEntries(owner, repo, number)
	if err != nil {
		s.logger.Warn("context read failed", "repo", owner+"/"+repo, "number", number, "err", err)
		return []contextstore.Entry{}
	}
	return entries
}

// loadContextEntries distinguishes an empty store from a read failure so MCP
// review tools can surface a corrupt or unreadable context file instead of
// silently falling back to the PR description.
func (s *Server) loadContextEntries(owner, repo string, number int) ([]contextstore.Entry, error) {
	if s.context == nil {
		return []contextstore.Entry{}, nil
	}
	entries, err := s.context.List(owner, repo, number)
	if err != nil {
		return nil, err
	}
	if entries == nil {
		return []contextstore.Entry{}, nil
	}
	return entries, nil
}

// resolveContext returns stored entries when present and the PR description as
// a marked fallback when none exist. A store read failure is returned, not
// treated as an empty store.
func (s *Server) resolveContext(owner, repo string, number int, pr github.PR) (review.ResolvedContext, error) {
	entries, err := s.loadContextEntries(owner, repo, number)
	if err != nil {
		return review.ResolvedContext{}, err
	}
	if len(entries) > 0 {
		return review.ResolvedContext{Source: "entries", Entries: entries}, nil
	}
	return review.ResolvedContext{
		Source:      "pr_description",
		Fallback:    true,
		Entries:     []contextstore.Entry{},
		Description: pr.Description,
	}, nil
}

type contextArgs struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
	Source string `json:"source"`
	Title  string `json:"title"`
	URL    string `json:"url"`
	Body   string `json:"body"`
}

func (s *Server) mcpAddContext(_ context.Context, raw json.RawMessage) (any, error) {
	var args contextArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid add_context arguments")
	}
	tracked, err := s.trackedRepo(args.Repo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.Number); err != nil {
		return nil, err
	}
	if s.context == nil {
		return nil, mcp.Errorf("internal_error", "context store is not configured")
	}
	entry, err := s.context.Add(tracked.Owner, tracked.Name, args.Number, contextstore.Input{
		Source: args.Source,
		Title:  args.Title,
		URL:    args.URL,
		Body:   args.Body,
	})
	if err != nil {
		return nil, contextToolError(err)
	}
	return entry, nil
}

type removeContextArgs struct {
	Repo    string `json:"repo"`
	Number  int    `json:"number"`
	EntryID string `json:"entryID"`
}

func (s *Server) mcpRemoveContext(_ context.Context, raw json.RawMessage) (any, error) {
	var args removeContextArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid remove_context arguments")
	}
	tracked, err := s.trackedRepo(args.Repo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.Number); err != nil {
		return nil, err
	}
	if s.context == nil {
		return nil, mcp.Errorf("internal_error", "context store is not configured")
	}
	entries, err := s.context.Remove(tracked.Owner, tracked.Name, args.Number, args.EntryID)
	if err != nil {
		return nil, contextToolError(err)
	}
	return map[string]any{
		"removed": strings.TrimSpace(args.EntryID),
		"entries": entries,
	}, nil
}

func contextToolError(err error) error {
	var storeErr *contextstore.Error
	if errors.As(err, &storeErr) {
		return &mcp.Error{Code: storeErr.Code, Message: storeErr.Message}
	}
	return &mcp.Error{Code: "internal_error", Message: fmt.Sprintf("context store failed: %v", err)}
}
