# Glossary

The shared vocabulary for Triage. Use these terms in code, UI copy, issues and
agent instructions, and prefer them over near-synonyms. Rules live in the owning
skill.

## Reading PRs

- **Tracked repo**: a repository in `repos` in `~/.triage/config.json`.
- **Repo path**: an entry in `repoPaths` mapping a tracked repo to its local
  clone.
- **Viewer**: the authenticated GitHub user, used to decide which PRs are mine.
- **Deck**: the PR list for the active tab, grouped into tab-specific
  **buckets** (blocked, ready, waiting, review, needs, yours, drafts) and
  ordered by bucket, severity and recency. Drafts override other buckets.
- **PR detail**: the one-screen view with detail bar, Context row, diff strip,
  diff and review bar.
- **Context**: stored context entries, or the PR body when none exist, shown in
  the Context row.

## Review

- **Review**: the harness-driven check of the PR head in a disposable
  worktree, producing findings and a verdict.
- **Explain**: the harness-written explanation shown in the review bar.
- **Artifact**: a stored Explain or Review output for a specific SHA. An
  artifact whose SHA is not the PR head is **stale** and served for reference
  only.
- **Finding**: an inline review point anchored to a file and line of the PR
  head. It is the only thing that becomes an inline review thread. Findings the
  server refuses to show stay listed as **dropped findings** with a reason.
- **Verdict**: the review's overall call (`safeToMerge`, summary, overridden).
- **Dismissal**: a user-only durable decision to keep one finding out of active
  findings and future review briefs until the cited code changes or the user
  restores it.

## Publishing

- **Publish**: create one pending review on GitHub from the current findings.
- **Draft review**: the pending review on GitHub that holds published comments
  until the user submits it.
- **Pending comment**: a comment on the draft review that is not submitted yet,
  rendered in place of the finding that produced it.

## Platform

- **Guideline**: a repository instruction file read by Review for convention
  findings, such as `AGENTS.md` or `.skills/<name>/SKILL.md`.
- **Cache**: provider responses stored on disk under `~/.triage/cache` with
  ETags and TTLs.
