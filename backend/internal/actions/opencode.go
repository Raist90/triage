package actions

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/Raist90/triage/backend/internal/review"
)

// OpencodeAgentID is the review agent defined by the app-owned OpenCode config.
// The CLI silently falls back to the default agent when the id is unknown, so
// the runner verifies the config before enabling the backend.
const OpencodeAgentID = "triage-review"

// MinOpencodeVersion is the oldest CLI whose config and flags Triage was
// validated against: the `agents`/`providers` config keys, the resolved
// permission shape and `run --archived`. An older CLI can still pass the agent
// check and then fail every run, or silently drop the no-thinking variant, so
// startup gates on the version instead of discovering that at review time.
const MinOpencodeVersion = "2.4.4"

// minOpencodeVersion is MinOpencodeVersion split for comparison; the test keeps
// the two in sync.
var minOpencodeVersion = [3]int{2, 4, 4}

// VerifyOpencodeVersion fails when the installed CLI predates
// MinOpencodeVersion. `opencode --version` prints "opencode v2.4.4"; any prefix
// and a pre-release or build suffix are ignored.
func VerifyOpencodeVersion(ctx context.Context, path string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	output, err := exec.CommandContext(ctx, path, "--version").Output()
	if err != nil {
		return fmt.Errorf("actions: read opencode version: %w", err)
	}
	version, err := parseOpencodeVersion(string(output))
	if err != nil {
		return err
	}
	if compareVersions(version, minOpencodeVersion) < 0 {
		return fmt.Errorf("actions: opencode %d.%d.%d is older than the supported %s",
			version[0], version[1], version[2], MinOpencodeVersion)
	}
	return nil
}

// parseOpencodeVersion reads the first dotted numeric version in the output.
// Missing components count as zero, so "v2.4" is 2.4.0.
func parseOpencodeVersion(value string) ([3]int, error) {
	var version [3]int
	start := strings.IndexFunc(value, func(r rune) bool { return r >= '0' && r <= '9' })
	if start < 0 {
		return version, fmt.Errorf("actions: no opencode version in %q", strings.TrimSpace(value))
	}
	field := value[start:]
	for index := range version {
		digits := 0
		for digits < len(field) && field[digits] >= '0' && field[digits] <= '9' {
			digits++
		}
		for _, digit := range field[:digits] {
			version[index] = version[index]*10 + int(digit-'0')
		}
		if digits == len(field) || field[digits] != '.' {
			break
		}
		field = field[digits+1:]
	}
	return version, nil
}

func compareVersions(a, b [3]int) int {
	for index := range a {
		if a[index] != b[index] {
			if a[index] < b[index] {
				return -1
			}
			return 1
		}
	}
	return 0
}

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

type opencodeVariant struct {
	ID   string         `json:"id"`
	Body map[string]any `json:"body,omitempty"`
}

type opencodeProviderModel struct {
	Variants []opencodeVariant `json:"variants,omitempty"`
}

type opencodeProvider struct {
	Models map[string]opencodeProviderModel `json:"models,omitempty"`
}

type opencodeConfig struct {
	Schema    string                      `json:"$schema"`
	Snapshots bool                        `json:"snapshots"`
	Agents    map[string]opencodeAgent    `json:"agents"`
	Providers map[string]opencodeProvider `json:"providers,omitempty"`
}

// noThinkingVariants returns the variant that turns DeepSeek reasoning off.
// OpenCode has no reasoning flag; the model selector's #variant suffix is the
// only switch. The catalog ships a `none` variant for some providers but not
// all, so the app config defines it. The body differs by provider: DeepSeek
// direct reads `thinking.type = disabled`, while OpenCode Go rejects
// `thinking` ("requires a native Responses target") and accepts
// `reasoning.effort = none` instead.
func noThinkingVariants(body map[string]any) []opencodeVariant {
	return []opencodeVariant{{ID: "none", Body: body}}
}

// reviewPermissions denies every tool. DeepSeek loops on Read and Grep and never
// returns the review, so the OpenCode backend reviews the change report only.
var reviewPermissions = []opencodePermission{
	{Action: "*", Resource: "*", Effect: "deny"},
}

// DefaultOpencodeDir is the app-owned OpenCode config directory.
func DefaultOpencodeDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("actions: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "opencode"), nil
}

// opencodeEnv returns the process environment for the app-owned CLI. A project
// config inside the reviewed worktree is untrusted: OpenCode merges it after
// the app config, so a pull request could grant the review agent edit, shell
// or network access. Disabling project config keeps the verified permissions
// authoritative.
func opencodeEnv(configDir string) []string {
	blocked := map[string]bool{
		"OPENCODE_CONFIG":                 true,
		"OPENCODE_CONFIG_CONTENT":         true,
		"OPENCODE_CONFIG_DIR":             true,
		"OPENCODE_CONFIG_PROJECT_DISABLE": true,
		"OPENCODE_DISABLE_PROJECT_CONFIG": true,
	}
	env := make([]string, 0, len(os.Environ())+2)
	for _, value := range os.Environ() {
		key, _, _ := strings.Cut(value, "=")
		if blocked[key] {
			continue
		}
		env = append(env, value)
	}
	return append(env,
		"OPENCODE_CONFIG_DIR="+configDir,
		"OPENCODE_DISABLE_PROJECT_CONFIG=1",
	)
}

// opencodeSystemPrompt adds the review schema to the agent prompt. Claude gets
// the schema through --json-schema, which OpenCode does not have; without this
// the model has to guess the field names and the server silently discards the
// answer.
func opencodeSystemPrompt() string {
	return review.OpencodeSystemPrompt + "\n\nReturn exactly one JSON object that validates against this JSON Schema. Do not wrap it in markdown fences.\n\n" + review.JSONSchema()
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
				System:      opencodeSystemPrompt(),
				Permissions: reviewPermissions,
			},
		},
		Providers: map[string]opencodeProvider{
			"deepseek": {
				Models: map[string]opencodeProviderModel{
					"deepseek-flash": {Variants: noThinkingVariants(map[string]any{
						"thinking": map[string]any{"type": "disabled"},
					})},
				},
			},
			"opencode-go": {
				Models: map[string]opencodeProviderModel{
					"deepseek-v4.1-flash": {Variants: noThinkingVariants(map[string]any{
						"reasoning": map[string]any{"effort": "none"},
					})},
				},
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
	cmd.Env = opencodeEnv(dir)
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
	for _, action := range []string{
		"edit", "shell", "webfetch", "websearch",
		"read", "grep", "glob", "external_directory", "question",
	} {
		if got := effectFor(permissions, action); got != "deny" {
			return fmt.Errorf("actions: opencode agent permission %s = %q, want %q", action, got, "deny")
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
