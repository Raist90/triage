package actions

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/Raist90/triage/backend/internal/review"
)

// OpencodeAgentID is the review agent defined by the app-owned OpenCode config.
// The CLI silently falls back to the default agent when the id is unknown, so
// the runner verifies the config before enabling the backend.
const OpencodeAgentID = "triage-review"

type opencodePermission struct {
	Action   string `json:"action"`
	Resource string `json:"resource"`
	Effect   string `json:"effect"`
}

type opencodeAgent struct {
	Mode        string               `json:"mode"`
	Description string               `json:"description"`
	System      string               `json:"system"`
	Permissions []opencodePermission `json:"permissions"`
}

type opencodeConfig struct {
	Schema    string                   `json:"$schema"`
	Snapshots bool                     `json:"snapshots"`
	Agents    map[string]opencodeAgent `json:"agents"`
}

// reviewPermissions is deny-by-default. Later rules win, so read, grep and glob
// are the entire filesystem surface, and external paths stay out of it.
var reviewPermissions = []opencodePermission{
	{Action: "*", Resource: "*", Effect: "deny"},
	{Action: "read", Resource: "*", Effect: "allow"},
	{Action: "grep", Resource: "*", Effect: "allow"},
	{Action: "glob", Resource: "*", Effect: "allow"},
	{Action: "external_directory", Resource: "*", Effect: "deny"},
	{Action: "question", Resource: "*", Effect: "deny"},
}

// DefaultOpencodeDir is the app-owned OpenCode config directory.
func DefaultOpencodeDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("actions: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "opencode"), nil
}

// EnsureOpencodeConfig writes the review agent config. The directory is
// app-owned and passed to the child as OPENCODE_CONFIG_DIR, so the user's own
// global config and agents are not involved.
func EnsureOpencodeConfig(dir string) error {
	cfg := opencodeConfig{
		Schema:    "https://opencode.ai/config.json",
		Snapshots: false,
		Agents: map[string]opencodeAgent{
			OpencodeAgentID: {
				Mode:        "primary",
				Description: "Triage automatic review. Read-only.",
				System:      review.SystemPrompt,
				Permissions: reviewPermissions,
			},
		},
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return fmt.Errorf("actions: encode opencode config: %w", err)
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("actions: create opencode config dir: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".opencode-*.json")
	if err != nil {
		return fmt.Errorf("actions: create opencode config: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("actions: write opencode config: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("actions: close opencode config: %w", err)
	}
	return os.Rename(name, filepath.Join(dir, "opencode.json"))
}

// VerifyOpencodeAgent fails unless the CLI resolves the review agent from the
// app config and its permissions are the expected deny-by-default set. Without
// this check an unreadable config would silently run the default, unrestricted
// agent.
func VerifyOpencodeAgent(ctx context.Context, path, dir string) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "debug", "agents", "--standalone")
	cmd.Env = append(os.Environ(), "OPENCODE_CONFIG_DIR="+dir)
	output, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("actions: list opencode agents: %w", err)
	}
	var agents []struct {
		ID          string               `json:"id"`
		Permissions []opencodePermission `json:"permissions"`
	}
	if err := json.Unmarshal(output, &agents); err != nil {
		return fmt.Errorf("actions: decode opencode agents: %w", err)
	}
	for _, agent := range agents {
		if agent.ID != OpencodeAgentID {
			continue
		}
		if err := verifyReviewPermissions(agent.Permissions); err != nil {
			return err
		}
		return nil
	}
	return fmt.Errorf("actions: opencode agent %q is not configured", OpencodeAgentID)
}

func verifyReviewPermissions(permissions []opencodePermission) error {
	checks := map[string]string{
		"edit":               "deny",
		"shell":              "deny",
		"webfetch":           "deny",
		"websearch":          "deny",
		"read":               "allow",
		"grep":               "allow",
		"glob":               "allow",
		"external_directory": "deny",
		"question":           "deny",
	}
	for action, want := range checks {
		if got := effectFor(permissions, action); got != want {
			return fmt.Errorf("actions: opencode agent permission %s = %q, want %q", action, got, want)
		}
	}
	return nil
}

// effectFor applies the documented last-match-wins rule. The rules here use
// only "*" patterns, so an exact match is enough.
func effectFor(permissions []opencodePermission, action string) string {
	effect := ""
	for _, permission := range permissions {
		if permission.Action == "*" || permission.Action == action {
			effect = permission.Effect
		}
	}
	return effect
}
