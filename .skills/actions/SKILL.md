---
name: actions
description: Use when working on harness-driven Explain/Review over MCP, review briefs and guides, finding validation against the diff, review worktrees, context entries, artifact storage, or the runtime handshake. Covers internal/mcp, internal/runtimefile, internal/contextstore, internal/actions, internal/review and internal/worktree.
---

# Harness-driven reviews

Triage does not run a model or a model CLI. The user's harness owns the model,
agent loop and subagents; Triage owns the PR data, disposable worktree,
validation, context and artifacts. The contract is a stdio MCP bridge.

- **Transport.** The sidecar writes `~/.triage/runtime.json` (mode `0600`,
  fields `port`, `token`, `pid`) on startup and removes it on clean shutdown
  only if it still owns the file. `triage-server mcp` is a stdio bridge that
  reads that file per call, forwards newline-delimited JSON-RPC frames to
  `POST http://127.0.0.1:<port>/mcp/rpc` with the bearer token, matches
  responses by id concurrently and serializes stdout writes. Logs go to stderr.
  A missing or stale runtime file returns a `triage_unreachable` JSON-RPC error.
- **Protocol.** `POST /mcp/rpc` bypasses Huma and is not in `openapi.json`.
  `internal/mcp` implements initialize/ping/tools/list/tools/call and ignores
  notifications. Tool failures return `isError: true` with a JSON error object
  carrying a stable `code` and `message`.
- **Tools.** `list_prs`, `get_pr`, `get_diff`, `start_review`, `save_review`,
  `delete_finding`, `clear_review`, `add_context`, `remove_context`,
  `write_explain`. Every PR tool requires a repo tracked in `config.Repos`; no
  tool accepts a filesystem path. No MCP tool publishes, comments, submits,
  merges or otherwise writes to GitHub.
- **Review brief.** `start_review` refreshes PR metadata, ensures the worktree
  at the current head and returns `ReviewBrief` with the versioned guide in
  `internal/review/guide.go`, PR metadata, resolved context, guidelines (12 KB),
  changed files, semantic report (96 KB) and uncovered raw patches (48 KB),
  with omitted files named in `notes`. A missing `sem` degrades to raw patches
  with a note. All data sections are untrusted in the guide.
- **Validation.** `save_review` checks the head SHA (`head_moved` on mismatch),
  loads the cached diff and worktree guidelines, and passes the submitted
  review through `review.Sanitize` with `review.Grounding`. The model supplies
  one exact changed line as `evidence`; the server resolves the line, assigns
  IDs, enforces caps/dedupe/guideline quotes and owns `safeToMerge`. Dropped
  findings and reasons stay in the artifact. `delete_finding` keeps remaining
  IDs stable and reapplies `review.ApplyVerdictRule`.
- **Worktrees.** Root is `~/.triage/worktrees/<owner>/<repo>/<number>`. The
  worktree lives from `start_review` until a successful `save_review`, a
  `clear_review` or startup pruning; a failed save leaves it in place. The
  server never stages, commits, pushes or checks out code elsewhere.
  `Settings → Clear worktrees` removes the whole tree and prunes registrations.
- **Context.** `internal/contextstore` stores ordered entries at
  `~/.triage/context/<owner>/<repo>/<number>.json` (mode `0600`, atomic writes).
  IDs are assigned `C1`, `C2`, ... in order; existing IDs stay stable and the
  next ID is one past the highest remaining entry, so a removed highest ID can
  be reused. Caps are 20 entries,
  32 KB of bodies, 8 KB per body, 40-rune source, 200-rune title and an
  `http`/`https` URL up to 500 characters; cap violations are errors, not silent
  truncation. `get_pr` and `start_review` use stored entries when present and
  the PR description as a marked fallback otherwise. Context is independent of
  the head and survives cache invalidation and artifact clearing.
- **Artifacts.** `~/.triage/artifacts/<owner>/<repo>/<number>/<sha>/<action>.json`
  with action ids `review` and `explain`. MCP artifacts set `origin: "mcp"`,
  an optional display-only `signature` (trimmed, 80 runes), an empty model and
  prompt version, zero usage, and the server timestamp. Older artifacts keep
  their model and prompt version and an empty origin reads as `app`.
- **HTTP.** `GET /pr/{owner}/{repo}/{n}/artifacts/{kind}` (review or explain)
  returns the current-head artifact, the latest stale one with `stale: true`,
  or an empty object. `POST .../review/draft` takes only `replace` and reads the
  current-head review artifact directly. `DELETE .../review/draft` discards the
  pending review; `POST /artifacts/clear` and `POST /worktrees/clear` clear
  runtime state.
