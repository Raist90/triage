package api

import (
	"context"
	"testing"

	"github.com/Raist90/triage/backend/internal/config"
)

func TestConfigViewDropsActionAvailability(t *testing.T) {
	cfg := config.Default()
	cfg.Repos = []config.Repo{{Owner: "acme", Name: "web", Path: "/tmp/web"}}
	server := &Server{cfg: cfg}

	view := server.configView(context.Background())
	if len(view.Repos) != 1 || view.Repos[0].Owner != "acme" || view.Repos[0].Name != "web" {
		t.Fatalf("repos = %+v", view.Repos)
	}
}
