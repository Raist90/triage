package api

import (
	"context"
	"strings"

	"github.com/Raist90/triage/backend/internal/config"
)

// configView derives what the webview may know: no model lists, prompts or
// executable paths. Action readiness is gone because harnesses own the model
// loop; only the config file and tracked repos remain.
func (s *Server) configView(_ context.Context) configResponse {
	repos := make([]repoView, 0, len(s.cfg.Repos))
	for _, repo := range s.cfg.Repos {
		repos = append(repos, repoView{Owner: repo.Owner, Name: repo.Name})
	}
	return configResponse{
		User:        s.cfg.User,
		Tabs:        s.cfg.Tabs,
		Linear:      s.cfg.Linear,
		Repos:       repos,
		ConfigPath:  s.cfg.Source,
		ConfigError: s.cfg.Problem,
	}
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
