package api

import (
	"context"
	"strings"

	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/worktree"
)

// configView derives what the webview may know: model labels only, never model
// ids it cannot select, prompts, or budgets.
func (s *Server) configView(ctx context.Context) configResponse {
	view := configResponse{
		User:        s.cfg.User,
		Tabs:        s.cfg.Tabs,
		Linear:      s.cfg.Linear,
		Actions:     []actionView{},
		Repos:       make([]repoView, 0, len(s.cfg.Repos)),
		ConfigPath:  s.cfg.Source,
		ConfigError: s.cfg.Problem,
	}

	reviewAvailable := false
	for _, action := range s.cfg.Actions.Items {
		item, ok := s.actionView(action)
		if !ok {
			continue
		}
		view.Actions = append(view.Actions, item)
		if action.Kind == "review" {
			reviewAvailable = true
		}
	}
	available := len(view.Actions) > 0
	if !available {
		view.ActionsReason = "Claude Code or a supported OpenCode CLI not found"
	}

	// Explain needs only a tracked repo and a CLI. Review also needs a local
	// checkout, so its readiness is per repo.
	for _, repo := range s.cfg.Repos {
		view.Repos = append(view.Repos, repoView{
			Owner:   repo.Owner,
			Name:    repo.Name,
			Actions: available,
			Review:  repoReview(ctx, s.worktrees, repo, reviewAvailable),
		})
	}
	return view
}

// actionView lists only the models whose backend CLI is present.
func (s *Server) actionView(action config.Action) (actionView, bool) {
	if s.runner == nil {
		return actionView{}, false
	}
	item := actionView{ID: action.ID, Label: action.Label, Kind: action.Kind}
	if len(action.Models) == 0 {
		if !s.runner.AvailableFor(action.Backend) {
			return actionView{}, false
		}
		return item, true
	}
	for _, model := range action.Models {
		if s.runner.AvailableFor(model.Backend) {
			item.Models = append(item.Models, modelView{ID: model.ID, Label: model.Label})
		}
	}
	if len(item.Models) == 0 {
		return actionView{}, false
	}
	item.DefaultModel = action.Model
	for _, model := range item.Models {
		if model.ID == action.Model {
			return item, true
		}
	}
	item.DefaultModel = item.Models[0].ID
	return item, true
}

// actionAvailable reports whether any backend the action can run is present.
func (s *Server) actionAvailable(action config.Action) bool {
	if s.runner == nil {
		return false
	}
	if len(action.Models) > 0 {
		for _, model := range action.Models {
			if s.runner.AvailableFor(model.Backend) {
				return true
			}
		}
		return false
	}
	return s.runner.AvailableFor(action.Backend)
}

// repoReview reports whether automatic review can run for one repo: the CLI must
// be present and the configured local path must be a git repository.
func repoReview(ctx context.Context, manager *worktree.Manager, repo config.Repo, reviewAvailable bool) repoReviewView {
	if repo.Path == "" {
		return repoReviewView{Available: false, Reason: "No local path configured"}
	}
	if manager != nil {
		if ok, reason := worktree.Status(ctx, repo.Path); !ok {
			return repoReviewView{Available: false, Reason: reason}
		}
	}
	return repoReviewView{Available: reviewAvailable}
}

func (s *Server) findRepo(owner, name string) (config.Repo, bool) {
	for _, repo := range s.cfg.Repos {
		if strings.EqualFold(repo.Owner, owner) && strings.EqualFold(repo.Name, name) {
			return repo, true
		}
	}
	return config.Repo{}, false
}

func (s *Server) findAction(actionID string) (config.Action, bool) {
	for _, action := range s.cfg.Actions.Items {
		if action.ID == actionID {
			return action, true
		}
	}
	return config.Action{}, false
}
