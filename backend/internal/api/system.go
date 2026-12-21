package api

import (
	"context"
	"net/http"

	"github.com/Raist90/triage/backend/internal/rebase"
)

// getHealth is the one unauthenticated route; the auth middleware exempts it.
func (s *Server) getHealth(context.Context, *struct{}) (*okOutput, error) {
	return &okOutput{Body: okResponse{OK: true}}, nil
}

// getConfig derives what the webview may know: no models, no prompts.
func (s *Server) getConfig(ctx context.Context, _ *struct{}) (*configOutput, error) {
	return &configOutput{Body: s.configView(ctx)}, nil
}

func (s *Server) invalidateCacheHandler(context.Context, *struct{}) (*clearedOutput, error) {
	cleared, err := s.cache.Clear()
	if err != nil {
		s.logger.Error("cache invalidation failed", "err", err)
		return nil, errorf(http.StatusInternalServerError, codeCache, "failed to clear cache")
	}
	return &clearedOutput{Body: clearedResponse{Cleared: cleared}}, nil
}

func (s *Server) clearArtifactsHandler(context.Context, *struct{}) (*clearedOutput, error) {
	if s.artifacts == nil {
		return nil, errorf(http.StatusServiceUnavailable, codeInternal, "artifacts are not configured")
	}
	cleared, err := s.artifacts.Clear()
	if err != nil {
		s.logger.Error("artifact clear failed", "err", err)
		return nil, errorf(http.StatusInternalServerError, codeInternal, "failed to clear artifacts")
	}
	return &clearedOutput{Body: clearedResponse{Cleared: cleared}}, nil
}

func (s *Server) clearWorktreesHandler(ctx context.Context, _ *struct{}) (*clearedOutput, error) {
	if s.worktrees == nil {
		return nil, errorf(http.StatusServiceUnavailable, codeInternal, "worktrees are not configured")
	}
	cleared, err := s.worktrees.Clear(ctx, s.cfg.Repos)
	if err != nil {
		s.logger.Error("worktree clear failed", "err", err)
		return nil, errorf(http.StatusInternalServerError, codeInternal, "failed to clear worktrees")
	}
	if s.rebaseDir != "" {
		rebaseCleared, err := rebase.Clear(s.rebaseDir)
		if err != nil {
			s.logger.Error("rebase clear failed", "err", err)
			return nil, errorf(http.StatusInternalServerError, codeInternal, "failed to clear rebase worktrees")
		}
		cleared += rebaseCleared
	}
	if s.briefs != nil {
		if _, err := s.briefs.Clear(); err != nil {
			s.logger.Error("brief clear failed", "err", err)
			return nil, errorf(http.StatusInternalServerError, codeInternal, "failed to clear briefs")
		}
	}
	return &clearedOutput{Body: clearedResponse{Cleared: cleared}}, nil
}
