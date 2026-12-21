---
name: actions
description: Use when working on harness-driven Explain/Review over MCP, review briefs and guides, finding validation against the diff, review worktrees, context entries, artifact storage, or the runtime handshake. Covers internal/mcp, internal/runtimefile, internal/contextstore, internal/actions, internal/review, internal/briefstore and internal/worktree.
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
  carrying a stable `code` and `message`. Tool descriptors advertise
  read-only, destructive and open-world hints. Unknown arguments in closed
  schema objects return `invalid_input` before the handler runs.
- **Tools.** `list_prs`, `get_pr`, `get_diff`, `start_review`, `read_brief`,
  `save_review`, `delete_finding`, `clear_review`, `add_context`,
  `remove_context`, `list_dependencies`, `add_dependency`, `remove_dependency`,
  `write_explain`. Every PR tool requires a repo tracked in
  `config.Repos`; no tool accepts a filesystem path. `read_brief` resolves a
  section name through the stored brief manifest and returns a bounded line
  slice from a byte offset (`nextOffset` resumes, even mid-line after the 16 KB
  cap), never a model-supplied path. No MCP tool publishes, comments, submits,
  merges or otherwise writes to GitHub.
- **Effort.** `start_review` takes `effort` as `low`, `balanced` or `high`;
  missing or empty means `balanced`, and any other value is `invalid_input`.
  Every effort covers all five review lenses and reports every distinct
  grounded finding, with no per-lens or per-pass finding cap. Low is one
  orchestrator pass with server-only sections, no subagents and no worktree
  reads. Balanced allows at most 2 subagents, server sections plus targeted
  reads, and groups all five lenses across them. High gives each lens its own
  subagent and allows worktree reads. The harness should ask the user or read
  the user's harness setting and pass `effort` to `start_review`. Triage does
  not run the model.
- **Review brief.** `start_review` refreshes PR metadata, ensures the worktree
  at the current head, writes the untrusted data sections under
  `~/.triage/briefs/<owner>/<repo>/<number>/<sha>/` (mode `0700` directories,
  `0600` files) and returns a compact `ReviewBrief` manifest with the version 9
  guide from `internal/review/guide.go` (or a pointer to the `instructions`
  section when the guide would exceed the budget), PR metadata, worktree and brief paths,
  context (full when it fits the compact 8 KB manifest budget, otherwise a
  preview plus entry count) and a `sections` list of `instructions`,
  `guidelines`, `context`, `changed-files` and `diff` files with byte, line,
  truncated and omitted metadata. The manifest bounds the PR title, notes and
  omitted file lists, and records anything it had to cut in `notes`. Per-effort
  budgets are guidelines / diff: low 8/40 KB, balanced 16/72 KB, high
  12/144 KB. `get_diff` keeps the high budgets. The `diff` section is the real
  unified git diff, with source patches ordered before generated output and
  lockfiles. Patches that do not fit are listed in the section `omitted`
  metadata, so the harness knows which files were left out without fetching
  them with `git diff`. Semantic `sem` data is not part of the review brief or
  MCP diff results; it is used only for the in-app diff view. All data sections
  are untrusted in the guide. The guide tells an
  orchestrator that spawned subagents to wait rather than review the diff or
  worktree in parallel, and to pass their returned findings directly to
  `save_review` instead of re-reading lines or sections to verify them.
- **Guidelines.** `review.GuidelineDocs` reads `AGENTS.md`, `CLAUDE.md`,
  `CONTRIBUTING.md`, `.github/CONTRIBUTING.md`, `docs/GLOSSARY.md` and every
  `.skills/<name>/SKILL.md` sorted by path, each file capped at 64 KB.
  `guidelines.md` starts with the path and first heading of every document,
  then the rendered documents within the effort budget. `start_review` and
  `save_review` fail with `internal_error` when the repository guidelines cannot
  be read instead of grounding conventions against partial documents.
- **Validation.** `save_review` checks field length limits with
  `review.Validate` and returns `invalid_input` listing every over-limit field;
  it never truncates finding text. It then checks the head SHA (`head_moved` on
  mismatch), loads the cached diff and worktree guideline documents, and passes
  the submitted review through `review.Sanitize` with `review.Grounding`. A
  convention finding may quote an exact rule from any guideline document; the
  server labels the matched path. The model quotes one changed source line as
  `evidence` and omits the leading diff marker. The server resolves the line,
  assigns IDs, dedupes, verifies guideline quotes, and owns `safeToMerge`.
  Every validated, distinct finding
  is kept with no finding-count cap; only duplicates and ungrounded or invalid
  findings are dropped. A dropped finding that claimed to block keeps the
  verdict unsafe, and an empty review only becomes safe when nothing was
  dropped or left unverified. Dropped findings and reasons stay in the
  artifact. `save_review` returns only `safeToMerge`, `summary`, `kept`,
  `dropped`, `unverified`, distinct `droppedReasons` and kept finding
  summaries with IDs. A second save at the same head returns `review_exists`
  unless `replace` is true. Replacing a review preserves IDs for findings that
  match the previous review and allocates fresh non-colliding IDs for new
  findings, so published comment markers never suppress a replacement.
  `delete_finding` keeps remaining IDs stable,
  reapplies `review.ApplyVerdictRule` and returns `removed`, `kept`,
  `safeToMerge` and `overridden`.
- **Worktrees and briefs.** Worktree root is
  `~/.triage/worktrees/<owner>/<repo>/<number>`. The worktree and brief live
  from `start_review` until a successful `save_review`, a `clear_review` or
  startup pruning; a failed save leaves both in place so evidence can be
  corrected. A new head rewrites the brief directory and removes the old head
  directory. The server never stages, commits, pushes or checks out code
  elsewhere. `Settings → Clear worktrees` removes the whole worktree tree,
  prunes registrations and clears the brief root.
- **Context.** `internal/contextstore` stores ordered entries at
  `~/.triage/context/<owner>/<repo>/<number>.json` (mode `0600`, atomic writes).
  IDs are assigned `C1`, `C2`, ... in order; existing IDs stay stable and the
  next ID is one past the highest remaining entry, so a removed highest ID can
  be reused. Caps are 20 entries,
  32 KB of bodies, 8 KB per body, 40-rune source, 200-rune title and an
  `http`/`https` URL up to 500 characters; cap violations are errors, not silent
  truncation. `get_pr` and `start_review` use stored entries when present and
  the PR description as a marked fallback otherwise; an unreadable context file
  fails those tools with `internal_error` rather than silently degrading, while
  PR detail still degrades to an empty list. Context is independent of the head
  and survives cache invalidation and artifact clearing.
- **Dependencies.** `internal/prdependencies` stores owner-recorded directed
  links at `~/.triage/prdependencies/dependencies.json` (mode `0600`, atomic
  writes). An edge points from a downstream PR to an upstream PR; repeated
  additions are idempotent, per-PR fan-out is capped at 20, and writes, cycle
  checks and persistence serialize under one lock. Upstream state is open,
  merged, closed or unknown; only a merged upstream satisfies the link. A repo
  removed from settings keeps its stored links and reads unknown. The manual
  link path in Context is the primary surface; harness tools declare the same
  local links with explicit user intent and never merge either endpoint.
- **Artifacts.** `~/.triage/artifacts/<owner>/<repo>/<number>/<sha>/<action>.json`
  with action ids `review` and `explain`. MCP artifacts set `origin: "mcp"`,
  an optional display-only `signature` (trimmed, 80 runes), an empty model and
  prompt version, zero usage, and the server timestamp. The `write_explain`
  result returns the artifact action, head SHA, timestamp, origin and optional
  signature. The full Markdown is stored on the artifact. Older artifacts keep
  their model and prompt version and an empty origin reads as `app`.
- **HTTP.** `GET /pr/{owner}/{repo}/{n}/artifacts/{kind}` (review or explain)
  returns the current-head artifact, the latest stale one with `stale: true`,
  or an empty object. Review responses also include other stored review
  artifacts, newest first. A provider failure while resolving the head is returned
  as an error instead of claiming an older artifact is current. `POST .../review/draft` takes only `replace` and reads the
  current-head review artifact directly. `DELETE .../review/draft` discards the
  pending review; `POST /artifacts/clear` and `POST /worktrees/clear` clear
  runtime state.
