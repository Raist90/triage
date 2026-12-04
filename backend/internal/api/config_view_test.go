package api

import (
	"context"
	"io"
	"log/slog"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/worktree"
)

func TestRepoReviewAvailability(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	repoDir := t.TempDir()
	if out, err := exec.Command("git", "init", repoDir).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v\n%s", err, out)
	}
	notRepo := t.TempDir()
	missing := filepath.Join(t.TempDir(), "absent")
	manager := worktree.New(filepath.Join(t.TempDir(), "worktrees"), nil)

	tests := []struct {
		name            string
		path            string
		claudeAvailable bool
		wantAvailable   bool
		wantReason      string
	}{
		{
			name:            "path and CLI",
			path:            repoDir,
			claudeAvailable: true,
			wantAvailable:   true,
		},
		{
			name:            "path without CLI",
			path:            repoDir,
			claudeAvailable: false,
			wantAvailable:   false,
		},
		{
			name:            "no path",
			claudeAvailable: true,
			wantAvailable:   false,
			wantReason:      "No local path configured",
		},
		{
			name:            "missing path",
			path:            missing,
			claudeAvailable: true,
			wantAvailable:   false,
			wantReason:      "Path does not exist",
		},
		{
			name:            "not a git repository",
			path:            notRepo,
			claudeAvailable: true,
			wantAvailable:   false,
			wantReason:      "Not a git repository",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := repoReview(context.Background(), manager, config.Repo{Path: test.path}, test.claudeAvailable)
			if got.Available != test.wantAvailable {
				t.Fatalf("available = %v, want %v", got.Available, test.wantAvailable)
			}
			if got.Reason != test.wantReason {
				t.Fatalf("reason = %q, want %q", got.Reason, test.wantReason)
			}
		})
	}
}

func TestActionViewFiltersModelsByBackend(t *testing.T) {
	review := config.Action{
		ID:      "review",
		Label:   "Review",
		Kind:    "review",
		Backend: config.BackendClaude,
		Model:   "claude-haiku-5-5",
		Models: []config.ModelOption{
			{ID: "claude-haiku-5-5", Label: "Claude", Backend: config.BackendClaude},
			{ID: "opencode-go/deepseek", Label: "DeepSeek", Backend: config.BackendOpencode},
		},
	}
	explain := config.Action{
		ID:      "explain",
		Label:   "Explain",
		Kind:    "explain",
		Backend: config.BackendClaude,
		Model:   "claude-haiku-5-5",
	}

	tests := []struct {
		name        string
		action      config.Action
		claudePath  string
		opencode    string
		opencodeDir string
		want        []string
		wantDefault string
		wantOK      bool
	}{
		{
			name:        "both backends",
			action:      review,
			claudePath:  "/bin/true",
			opencode:    "/bin/true",
			opencodeDir: t.TempDir(),
			want:        []string{"claude-haiku-5-5", "opencode-go/deepseek"},
			wantDefault: "claude-haiku-5-5",
			wantOK:      true,
		},
		{
			name:        "opencode only",
			action:      review,
			opencode:    "/bin/true",
			opencodeDir: t.TempDir(),
			want:        []string{"opencode-go/deepseek"},
			wantDefault: "opencode-go/deepseek",
			wantOK:      true,
		},
		{
			name:        "claude only",
			action:      review,
			claudePath:  "/bin/true",
			want:        []string{"claude-haiku-5-5"},
			wantDefault: "claude-haiku-5-5",
			wantOK:      true,
		},
		{
			name:   "no backend",
			action: review,
		},
		{
			name:       "no model list",
			action:     explain,
			claudePath: "/bin/true",
			wantOK:     true,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			runner := actions.New(
				config.ActionsConfig{},
				actions.NewStore(t.TempDir()),
				test.claudePath,
				test.opencode,
				test.opencodeDir,
				slog.New(slog.NewTextHandler(io.Discard, nil)),
			)
			t.Cleanup(runner.Shutdown)
			server := &Server{runner: runner}

			view, ok := server.actionView(test.action)
			if !test.wantOK {
				if ok {
					t.Fatalf("actionView included an action with no runnable backend: %+v", view)
				}
				return
			}
			if !ok {
				t.Fatal("actionView excluded a runnable action")
			}
			if len(test.want) == 0 {
				if len(view.Models) != 0 {
					t.Fatalf("models = %+v, want none", view.Models)
				}
				return
			}
			if len(view.Models) != len(test.want) {
				t.Fatalf("models = %+v, want %v", view.Models, test.want)
			}
			for index, want := range test.want {
				if view.Models[index].ID != want {
					t.Fatalf("model %d = %q, want %q", index, view.Models[index].ID, want)
				}
			}
			if view.DefaultModel != test.wantDefault {
				t.Fatalf("default = %q, want %q", view.DefaultModel, test.wantDefault)
			}
		})
	}
}
