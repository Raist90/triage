---
name: actions
description: Use when working on Explain/Review actions, model selection, SSE streaming, prompt budgets and PromptVersion, review finding validation against the diff, disposable review worktrees, artifact storage, or model CLI gating. Covers internal/actions, internal/review and internal/worktree.
---

# Model actions

Two PR-scoped actions, both run by the Go sidecar (never Rust, never the
webview) against a local model CLI. **Explain** reads only the unified diff and
runs through `claude`. **Review** checks out the PR head in a disposable
worktree, reads the semantic diff, and returns structured findings. Review can
run through `claude` or `opencode`, and the webview can pick a model for one run
from `/config.actions[].models`. Answers stream back over SSE.

- **Diff-only context for Explain.** `internal/api` loads the diff from GitHub
  REST through the same ETag cache as the diff route, and
  `actions.PromptData.WithDiff` turns it into a file list plus patch text with a
  byte budget. Files that do not fit are omitted and named in the prompt, never
  silently dropped. Dependency, generated and lock files are tried last so
  source changes win the budget.
- **Review context.** `internal/review` renders a bounded prompt: PR metadata,
  the PR description (8 KB), the repo's own `AGENTS.md` / `CLAUDE.md` /
  `CONTRIBUTING.md` (12 KB), `sem diff --format markdown --verbose` (96 KB) and
  a raw REST fallback for files sem does not parse (48 KB, 96 KB when sem is
  absent). Every changed file is either present or named as omitted. A separate
  `sem diff --patch --format json` run gives the server absolute entity ranges,
  which the prompt lists and the sanitizer uses to cross-check a citation.
  `PromptVersion` is part of the artifact identity; bump it on any prompt,
  budget, schema or finding-validation edit so old answers go stale.
- **Tools.** Explain runs with `--tools ""`: no filesystem, shell or network
  access. Claude review runs read-only with `Read`, `Grep`, `Glob`, restricted
  and `--permission-mode dontAsk`, cwd at the worktree. Never fall back to
  `--dangerously-skip-permissions`. OpenCode review uses the app-owned
  `~/.triage/opencode/opencode.json` agent `triage-review`, whose permissions
  deny every tool. DeepSeek loops on `Read` and `Grep` and never returns the
  review, so the OpenCode backend reviews the change report without tools. The
  child gets `OPENCODE_DISABLE_PROJECT_CONFIG=1`, because OpenCode merges a
  project config from the reviewed worktree after the app config and a pull
  request could otherwise grant edit, shell or network access. Startup verifies
  the resolved agent permissions before enabling the backend. The OpenCode CLI
  has no budget flag, so `MaxBudgetUSD` applies only to Claude and an OpenCode
  run is bounded by its timeout alone.
- **Model prompt.** Claude gets the review JSON schema through
  `--json-schema`. OpenCode has no equivalent flag, so the schema is appended
  to the agent's system prompt. `review.Parse` also requires both `verdict` and
  `findings` and rejects a document missing either, so an unknown reply shape
  can never be sanitized into a clean review. OpenCode model ids may pin a
  variant (`provider/model#none`). Both DeepSeek review models use `#none` and
  a dedicated one-pass prompt. The app config defines that variant per
  provider: DeepSeek direct uses `body.thinking.type = disabled`, while
  OpenCode Go rejects `thinking` and uses `body.reasoning.effort = none`. The
  CLI has no reasoning flag, and the catalog does not expose a reasoning-off
  variant for every provider.
  `OpencodePromptVersion` is separate from `PromptVersion`, so editing the
  DeepSeek path does not invalidate Claude Haiku artifacts.
- **Untrusted output.** PR title, body, diff, guidelines and every repository
  file are untrusted prompt input. The system prompt says so, and the server
  never trusts the reply: the model output is untrusted JSON, validated against
  the PR diff (severity, caps, dedupe, evidence, guideline quote) before it
  reaches the UI. The model never supplies a line number. It copies one changed
  line into `evidence`, and the server resolves the line from that quote; a
  finding whose quote is not on the changed side of the diff is hidden and
  counted as unverified, never shown as evidence for code the PR did not change.
  An entity is a label, not an anchor: a named entity that does not contain the
  evidence line is cleared, and the finding stays. Convention findings must also
  quote a rule from a guideline the run actually read; the server finds the
  section by quote, so a misnamed guideline file still keeps a real rule and an
  invented quote is dropped. A `blocking` finding always forces
  `safeToMerge: false`, and a hidden blocking finding keeps that verdict
  conservative. Every hidden finding is recorded in `dropped` with a stable
  reason and the submitted evidence.
- **Published findings.** Publishing creates one pending review on GitHub whose
  comment bodies start with a hidden `<!-- triage:finding:F1 -->` marker. The
  comments route merges submitted comments with the pending review's own
  comments (`GET /pulls/{n}/reviews/{id}/comments`), strips the marker into
  `findingID`, marks the draft comments `pending`, and derives each comment's
  `anchorText` from the last line of its `diff_hunk` so the diff can tell when
  the commented code changed. The diff renders the published comment instead of
  the finding that produced it.
- **Streamed, bounded.** Claude uses `--output-format stream-json`; OpenCode
  uses `--format json`. Both feed an NDJSON parser and SSE events `status`,
  `delta`, `done`, `error`. One job per PR+action; Explain times out at 5
  minutes, Review at 8 minutes; child process group killed on cancel and on app
  shutdown.
- **Artifacts.** `~/.triage/artifacts/<owner>/<repo>/<number>/<sha>/<action>.json`.
  The file records the model and prompt version, and the run request only
  reuses an artifact whose model and prompt version match. One artifact per SHA
  and action is kept, so running another model replaces the previous answer.
  An Explain artifact carries markdown and a nil `review`, a Review artifact
  carries the structured `review`. A SHA change makes the old answer stale:
  served with `stale: true` and a Re-run button, never as current.
  `Settings → Clear artifacts` removes the tree.
- **Gating.** A backend is enabled only when its CLI is found at startup:
  `exec.LookPath("claude")`, or `exec.LookPath("opencode")` plus a CLI at least
  `actions.MinOpencodeVersion` (checked with `opencode --version`), a successful
  app config write and agent permission check. `/config.actions` lists only
  actions with at least one runnable backend, and each action's `models` lists
  only models whose CLI is present. `actionsReason` explains an empty list.
  Review additionally needs a `repoPaths` entry whose path is a git repository.
- **HTTP.** `POST/GET /pr/{owner}/{repo}/{n}/actions/{id}`,
  `GET .../actions/{id}/stream` (SSE over `fetch`, bearer header — never a query
  token), `POST .../actions/{id}/cancel`, `POST .../review/draft` (publish the
  findings as one pending review), `DELETE .../review/draft` (discard it),
  `POST /artifacts/clear`, `POST /worktrees/clear`.
- **Config.** Action model, model allowlist, budget, tools, timeout and prompt
  live in `internal/config`; the webview only sees labels and default ids from
  `Models`. Adding an action is a config entry, not a new route or component.

## Worktrees

Automatic review is the only feature that touches a checkout. `~/.triage/worktrees`
belongs to the app: `Settings → Clear worktrees` deletes it. Do not use it for
development checkouts.

- Root is `~/.triage/worktrees/<owner>/<repo>/<number>`. `internal/worktree`
  creates it with `git worktree add --detach` from the configured local clone,
  after fetching `refs/pull/N/head` and the base branch into `refs/triage/*`.
- A leftover directory is reused when `HEAD` equals the fetched head and
  recreated otherwise; a completed run never leaves one behind. Jobs for the
  same PR are serialised by a per-PR lock.
- The worktree is removed when the run ends, on success, failure and cancel.
  `Settings → Clear worktrees` removes the whole tree and prunes registrations;
  it never touches artifacts, the cache or source clones.
- Nothing is ever staged, committed or pushed in a worktree. The app never
  writes the reviewed changes back anywhere; fixes happen outside Triage.
