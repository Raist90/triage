package api

import (
	"strings"

	"github.com/Raist90/triage/backend/internal/config"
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

// resolveContext returns the PR description as a marked fallback until stored
// context entries are introduced.
func (s *Server) resolveContext(_, _ string, _ int, pr github.PR) review.ResolvedContext {
	return review.ResolvedContext{
		Source:      "pr_description",
		Fallback:    true,
		Description: pr.Description,
	}
}
