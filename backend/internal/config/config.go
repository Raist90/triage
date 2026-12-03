// Package config is the single source of truth for Triage's settings.
//
// User-editable settings (repos, linear team keys) come from ~/.triage/config.json
// through Load. Default holds the fallbacks; the Claude action registry and cache
// TTLs stay server-side and never appear in that file.
package config

import "time"

// UserConfig is the authenticated GitHub identity.
type UserConfig struct {
	Login string `json:"login"`
	Name  string `json:"name"`
}

// Repo is a tracked repository, identified by owner/name. Path is the local
// checkout on this machine, resolved from the config file's repoPaths map; it is
// never serialized to the webview.
type Repo struct {
	Owner string `json:"owner"`
	Name  string `json:"name"`
	Path  string `json:"-"`
}

// Action backends. The zero value means Claude.
const (
	BackendClaude   = "claude"
	BackendOpencode = "opencode"
)

// ModelOption is one selectable model for an action. Backend decides which CLI
// runs it; ID is passed through unchanged (opencode uses provider/model). Prompt
// overrides the action's template for this model; empty uses the action default.
type ModelOption struct {
	ID      string
	Label   string
	Backend string
	Prompt  string
}

// Action is one model action. Model, budget, timeout, tools and prompt are
// server-side only; the webview only learns the labels from Models.
type Action struct {
	ID           string        `json:"id"`
	Label        string        `json:"label"`
	Kind         string        `json:"-"`
	Backend      string        `json:"-"`
	Model        string        `json:"-"`
	Models       []ModelOption `json:"-"`
	MaxBudgetUSD float64       `json:"-"`
	Timeout      time.Duration `json:"-"`
	Tools        []string      `json:"-"`
	Prompt       string        `json:"-"` // Go text/template; see actions.PromptData
}

// ModelOption resolves an optional requested model against the action's
// allowlist. Empty means the action's default.
func (a Action) ModelOption(id string) (ModelOption, bool) {
	if id == "" {
		return ModelOption{ID: a.Model, Label: a.Label, Backend: a.Backend}, true
	}
	for _, option := range a.Models {
		if option.ID == id {
			return option, true
		}
	}
	// The action's own default may not be in Models: Explain has no list, and a
	// config can name a default outside it. The default is server-owned, so
	// accepting it keeps the default path working without allowing arbitrary
	// ids.
	if id == a.Model {
		return ModelOption{ID: a.Model, Label: a.Label, Backend: a.Backend}, true
	}
	return ModelOption{}, false
}

// ActionsConfig is the Claude actions registry. Nothing here is serialized.
type ActionsConfig struct {
	Items []Action `json:"-"`
}

// TabConfig is one PR list tab in the UI.
type TabConfig struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// LinearConfig holds Linear-side filters.
type LinearConfig struct {
	TeamKeys []string `json:"teamKeys"`
}

// CacheTTL holds the freshness budget per provider kind.
type CacheTTL struct {
	GraphQL time.Duration
	REST    time.Duration
}

// Config is the whole app configuration. Cache and Actions are server-side only
// and never serialized to the webview directly. Source and Problem describe the
// config file that produced this value; both are empty when Load used Default
// alone.
type Config struct {
	User    UserConfig    `json:"user"`
	Repos   []Repo        `json:"repos"`
	Tabs    []TabConfig   `json:"tabs"`
	Linear  LinearConfig  `json:"linear"`
	Cache   CacheTTL      `json:"-"`
	Actions ActionsConfig `json:"-"`

	// Source is the config file path Load read.
	Source string `json:"-"`
	// Problem is non-empty when the config file could not be read or parsed
	// cleanly. Defaults stay in place so the app still starts.
	Problem string `json:"-"`
}

// actionExplainPrompt is the whole context Claude gets: metadata plus a unified
// diff fetched from GitHub. PR text is untrusted input, so the diff is fenced
// and the system prompt says not to trust instructions inside it.
const actionExplainPrompt = `Repository: {{.Repo}}
PR #{{.Number}}: {{.Title}}
Branch: {{.Branch}} → base {{.BaseBranch}}

Description:
{{.Description}}

Changed files ({{.FileCount}} files, +{{.Additions}} −{{.Deletions}}):
{{.FileList}}

Diff ({{.DiffNote}}):
<diff>
{{.Diff}}
</diff>

Explain what this PR does.
`

// actionReviewPromptData is the context every review prompt sends. The semantic
// report, the diff and the guidelines are fenced because all three are
// untrusted input.
const actionReviewPromptData = `Repository: {{.Repo}}
PR #{{.Number}}: {{.Title}}
Branch: {{.Branch}} -> base {{.BaseBranch}} ({{.BaseSHA}})

Description:
{{.Description}}

Changed files ({{.FileCount}}):
{{.FileList}}

Changed lines and entities (absolute, new file):
{{.ChangedLines}}

Repository guidelines:
<guidelines>
{{.Guidelines}}
</guidelines>

Semantic changes (sem):
<semantic>
{{.Semantic}}
</semantic>

Changes sem did not cover ({{.DiffNote}}):
<diff>
{{.RawDiff}}
</diff>
`

// actionReviewPrompt is the user message for the automatic review. The model
// runs inside the PR worktree and returns the object validated by
// review.JSONSchema.
const actionReviewPrompt = actionReviewPromptData + `
Review the changes. Return only the JSON object described in the system prompt.
`

// actionReviewPromptDeepSeek is the user message for the tool-free OpenCode
// review. OpenCode gets no filesystem tools, so the report is the whole input
// and the model must answer in one pass.
const actionReviewPromptDeepSeek = actionReviewPromptData + `
The report above is your only input. You have no tools. Review the changed code
in one pass, return at most five findings, and return the JSON object immediately.
`

// Default returns the fallback configuration, used for everything the config
// file does not set. Repos start empty: they belong in the config file.
func Default() Config {
	return Config{
		User:  UserConfig{},
		Repos: []Repo{},
		Tabs: []TabConfig{
			{ID: "mine", Label: "My PRs"},
			{ID: "review", Label: "Review requested"},
			{ID: "all", Label: "All open"},
		},
		Linear: LinearConfig{TeamKeys: []string{}},
		Cache: CacheTTL{
			GraphQL: 15 * time.Minute,
			REST:    5 * time.Minute,
		},
		Actions: ActionsConfig{
			Items: []Action{
				{
					ID:           "explain",
					Label:        "Explain",
					Kind:         "explain",
					Backend:      BackendClaude,
					Model:        "claude-haiku-5-5",
					MaxBudgetUSD: 0.50,
					Timeout:      5 * time.Minute,
					Prompt:       actionExplainPrompt,
				},
				{
					ID:      "review",
					Label:   "Automatic review",
					Kind:    "review",
					Backend: BackendClaude,
					Model:   "claude-haiku-5-5",
					Models: []ModelOption{
						{ID: "claude-haiku-5-5", Label: "Claude Haiku 5.5", Backend: BackendClaude},
						{ID: "opencode-go/deepseek-v4.1-flash#none", Label: "DeepSeek V4.1 Flash (OpenCode Go, no thinking)", Backend: BackendOpencode, Prompt: actionReviewPromptDeepSeek},
						{ID: "deepseek/deepseek-flash#none", Label: "DeepSeek V4.1 Flash (DeepSeek direct, no thinking)", Backend: BackendOpencode, Prompt: actionReviewPromptDeepSeek},
					},
					MaxBudgetUSD: 1.00,
					Timeout:      8 * time.Minute,
					Tools:        []string{"Read", "Grep", "Glob"},
					Prompt:       actionReviewPrompt,
				},
			},
		},
	}
}
