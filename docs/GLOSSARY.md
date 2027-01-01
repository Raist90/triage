# Glossary

The shared vocabulary for Triage. Use these terms in code, UI copy, issues and
agent instructions, and prefer them over near-synonyms. Rules live in the owning
skill.

## Reading PRs

- **Tracked repo**: a repository in `repos` in `~/.triage/config.json`.
- **Repo path**: an entry in `repoPaths` mapping a tracked repo to its local
  clone.
- **Viewer**: the authenticated GitHub user, used to decide which PRs are mine.
- **Repositories**: the first screen in each PR tab. Choose one tracked repo
  or open **All my PRs**, **All review requests** or **All open PRs** to see
  the active tab’s deck grouped by tracked repo.
- **Deck**: the PR list for the active tab. Each row marks whether the PR
  is ready for review, a draft, merged or closed. The deck keeps its tab-specific bucket order, severity and recency. My PRs orders
  open PRs by the owner’s next action, including a first pass and changes
  since review. The **accepted deck** is the order, buckets and stacks the user
  is looking at: background answers update its row details in place and never
  reorder it. A **staged list** is a fresh answer whose order, buckets or
  stacks differ from the accepted deck; Update list or a manual refresh makes
  it the accepted deck. Both refetch from GitHub and show the loading skeleton.
  A remote update to the selected PR marks it **Updated**: its opened snapshot
  and diff stay on screen until Refresh adopts the newer head.
- **PR detail**: a PR has a header, Overview and Diff tabs, and a
  Review bar with finding cards for up to three findings, a file-grouped index
  for larger reviews, and Conversation. Merged and closed PRs keep this
  detail in read-only mode.
- **Overview**: the initial tab with the PR title, Description and Explain.
- **Context**: stored entries shown in Description in source order. Description
  falls back to the PR body when no entries exist.
- **Diff**: the tab for changed files, inline findings and comment threads.
- **Stack**: a group of linked PRs that share a base PR targeting the
  repository’s default branch in the loaded tab. The list shows each PR once,
  with longer branches first and children above their parents. The latest
  member update determines the group’s order. A match keeps every path through
  that PR visible, with nonmatching members muted.
  Stacks of up to four PRs open by default. Larger stacks fold into the
  base row with a PR count and a summary of failing checks, pending checks
  and requested changes. Each row opens its PR without changing filters.
- **Linked PRs**: PRs linked when one PR’s base repository and branch match
  another PR’s head repository and branch. Merged and closed PRs kept in the
  deck until the user accepts a refresh still participate in stacks and linked
  targets; refreshing removes them. A linked list row shows
  `→ #<number>` for a target in the same repository or `→ owner/repo#<number>`
  for a target in another repository. In a stack the target opens that PR.
  If no loaded PR matches, the row shows the target branch. The list hides targets on the repository’s default branch.
  The detail bar shows both branch names and lets you copy either one.
  For a non-default target, it opens the linked PR or offers a choice when
  several match, even outside the current list. Back retraces those jumps.

## Review

- **Review checkpoint**: the exact PR revision the Viewer marked reviewed in
  Triage. It is local to the Viewer and PR. **Since last review** compares the
  checkpoint with the current head when the comparison is complete. PR detail reads existing checkpoints and offers no checkpoint writes.

- **Review**: the harness-driven check of the PR head in a disposable
  worktree, producing findings and a verdict.
- **Explain**: the harness-written explanation shown in Overview.
- **Artifact**: a stored Explain or Review output for a specific SHA. An
  artifact whose SHA is not the PR head is **stale** and served for reference
  only. **Previous reviews** shows stored verdict summaries and findings from
  earlier commits in the review bar.
- **Finding**: an inline review point anchored to a file and line of the PR
  head. It is the only thing that becomes an inline review thread. Findings the
  server refuses to show stay listed as **dropped findings** with a reason.
- **Verdict**: the review's overall call (`safeToMerge`, summary, overridden).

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
