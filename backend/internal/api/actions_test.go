package api

import (
	"io"
	"log/slog"
	"testing"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/config"
)

func TestSelectModel(t *testing.T) {
	review := config.Action{
		ID:      "review",
		Model:   "claude-haiku-5-5",
		Backend: config.BackendClaude,
		Models: []config.ModelOption{
			{ID: "claude-haiku-5-5", Label: "Claude Haiku 5.5", Backend: config.BackendClaude},
			{ID: "opencode-go/deepseek#none", Label: "DeepSeek", Backend: config.BackendOpencode, Prompt: "deep"},
		},
	}
	explain := config.Action{
		ID:      "explain",
		Kind:    "explain",
		Model:   "claude-haiku-5-5",
		Backend: config.BackendClaude,
	}

	tests := []struct {
		name       string
		action     config.Action
		requested  string
		claudePath string
		opencode   string
		openDir    string
		wantID     string
		wantPrompt string
		wantErr    bool
	}{
		{
			name:       "requested available model wins",
			action:     review,
			requested:  "opencode-go/deepseek#none",
			claudePath: "/bin/true",
			opencode:   "/bin/true",
			openDir:    t.TempDir(),
			wantID:     "opencode-go/deepseek#none",
			wantPrompt: "deep",
		},
		{
			name:      "requested backend missing",
			action:    review,
			requested: "opencode-go/deepseek#none",
			wantErr:   true,
		},
		{
			name:       "requested model not listed",
			action:     review,
			requested:  "made-up",
			claudePath: "/bin/true",
			wantErr:    true,
		},
		{
			name:       "default when its backend is present",
			action:     review,
			claudePath: "/bin/true",
			opencode:   "/bin/true",
			openDir:    t.TempDir(),
			wantID:     "claude-haiku-5-5",
		},
		{
			name:       "fallback to the first available model",
			action:     review,
			opencode:   "/bin/true",
			openDir:    t.TempDir(),
			wantID:     "opencode-go/deepseek#none",
			wantPrompt: "deep",
		},
		{
			name:       "no model list keeps the default",
			action:     explain,
			claudePath: "/bin/true",
			wantID:     "claude-haiku-5-5",
		},
		{
			name:    "no backend at all",
			action:  explain,
			wantErr: true,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			runner := actions.New(
				config.ActionsConfig{},
				actions.NewStore(t.TempDir()),
				test.claudePath,
				test.opencode,
				test.openDir,
				slog.New(slog.NewTextHandler(io.Discard, nil)),
			)
			t.Cleanup(runner.Shutdown)
			server := &Server{runner: runner}

			option, err := server.selectModel(test.action, test.requested)
			if test.wantErr {
				if err == nil {
					t.Fatalf("selectModel = %+v, want an error", option)
				}
				return
			}
			if err != nil {
				t.Fatalf("selectModel: %v", err)
			}
			if option.ID != test.wantID {
				t.Fatalf("model = %q, want %q", option.ID, test.wantID)
			}
			if option.Prompt != test.wantPrompt {
				t.Fatalf("prompt = %q, want %q", option.Prompt, test.wantPrompt)
			}
		})
	}
}
