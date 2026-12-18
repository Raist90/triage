# Glossary

The shared vocabulary for Triage. Use these terms in code, UI copy, issues and
agent instructions, and prefer them over near-synonyms. Rules live in the owning
skill.

## Reading PRs

- **Tracked repo**: a repository in `repos` in `~/.triage/config.json`.
- **Repo path**: an entry in `repoPaths` mapping a tracked repo to its local
  clone.
- **Viewer**: the authenticated GitHub user, used to decide which PRs are mine.
- **Deck**: the PR list for the active tab, grouped into **buckets** (blocked,
  ready, waiting) and ordered by cursor.
- **PR detail**: the one-screen view with detail bar, Context row, diff strip,
  diff and review bar.
- **Context**: stored context entries, or the PR body when none exist, shown in
  the Context row.
- **Diff strip**: the row with change stats and the file picker.

## Review

- **Review**: the harness-driven check of the PR head in a disposable
  **worktree**, producing findings and a verdict.
- **Explain**: the harness-written Markdown explanation shown read-only in the
  review bar.
- **Action**: an Explain or Review run, identified by `explain` or `review`.
- **Artifact**: a stored Explain or Review output for a specific SHA under
  `~/.triage/artifacts`. An artifact whose SHA is not the PR head is **stale**.
- **Brief**: the bounded review context the harness fetches over MCP.
- **Finding**: a validated inline review point anchored to a file and line of
  the PR head. It has a **severity**, a **category** and a line of **evidence**
  from the diff.
- **Anchored**: whether the server resolved a finding's evidence to a changed
  line. Unanchored findings are hidden.
- **Dropped finding**: a finding the server refused to show, kept with its
  reason.
- **Verdict**: the review's overall call (`safeToMerge`, summary, override).
- **Review bar**: the fixed right panel with state, verdict, finding index,
  conversation and explanation.

## Publishing

- **Publish**: create one pending review on GitHub from the current findings.
- **Draft review**: the pending review on GitHub that holds published comments
  until the user submits it.
- **Pending comment**: a comment on the draft review that is not submitted yet,
  rendered in place of the finding that produced it.
- **Marker**: the hidden `<!-- triage:finding:F1 -->` prefix in a published
  comment, stripped into `findingID` on read.
- **Comment**: a GitHub review or issue comment shown in the conversation or on
  a diff line.
- **Diff thread**: the shared frame that pins a comment or finding under its
  diff line.

## Platform

- **Semantic diff**: the diff enriched by `sem` with entity ranges and labels.
- **Guideline**: a repository instruction file read by Review for convention
  findings (`AGENTS.md`, `docs/GLOSSARY.md`, `.skills/<name>/SKILL.md` and
  similar).
- **Cache**: provider responses stored on disk under `~/.triage/cache` with
  ETags and TTLs.
