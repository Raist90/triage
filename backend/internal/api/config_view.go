package api

import (
	"context"
	"strings"

	"github.com/Raist90/triage/backend/internal/config"
)

// configView derives what the webview may know: no model lists, prompts or
// executable paths. Provider action readiness is gone because harnesses own
// the model loop; repos carry hasRepoPath so local Git actions can be gated.
func (s *Server) configView(_ context.Context) configResponse {
	repos := make([]repoView, 0, len(s.cfg.Repos))
	for _, repo := range s.cfg.Repos {
		repos = append(repos, repoView{Owner: repo.Owner, Name: repo.Name, HasRepoPath: repo.Path != ""})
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
