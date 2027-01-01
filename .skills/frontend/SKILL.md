---
name: frontend
description: Use when editing React/TypeScript UI under src/ — Tailwind theme tokens and color roles, the six-size type scale, bundled fonts, gradients, spacing and chrome sizes, pane layout and fullscreen, diff rendering, and TanStack Query / Zustand / src/lib/api.ts data-flow conventions. Also use for src/index.css theme changes.
---

# Frontend

Applies to `src/` (React webview). The Rust in `src-tauri/` is thin glue; see
`backend` for anything that crosses the HTTP contract.

## UI rules

Dark, quiet cockpit. Dense, aligned, low-chrome. The PR list and the PR detail
stay side by side; reviewing is the only flow that matters.

- **Type: Instrument Sans + Geist Sans + Geist Mono** (`src/index.css`, bundled woff2, OFL). Use the
  shared scale: `text-micro` 11, `text-meta` 12, `text-ui` 13,
  `text-prose` 14, `text-lead` 16, `text-title` 20, plus `text-code` 13/21 for
  code. Use 400 and 500 outside the cockpit.
  `text-sm`/`text-xs`/`text-2xs` are gone.
  `text-micro` is for labels and state tags only: 0.08em tracking for labels,
  0.06em for tags. Actions and values use `text-meta`, except dense metadata
  inside the diff rail.
- **Mono = identity data.** Branch, repo, PR number, SHA, counts, file paths,
  timestamps use `font-mono` + `tabular-nums`. Prose and UI labels stay sans. Mono
  disables ligatures (`font-variant-ligatures: none` in `index.css`); they
  break diff span boundaries and are never useful in identity data.
- **Color roles, not shades.** Use `canvas`, `surface`, `raised`, `line`,
  `line-strong`, `fg`, `fg-body`, `fg-muted`, `fg-faint` from `@theme`. Never
  hardcode `zinc-*` in components, never use opacity variants on text.
- **Accent: one green** (`accent`) for active rail, selected PRs, dots,
  primary action, focus. **Danger red** is semantic only: failing checks, merge conflicts and
  deletions. No other hues in chrome. Status color marks exceptions and
  decisions, not defaults: passing checks use a 6px accent dot in detail and pending states stay neutral,
  accent is an approval or the next action, danger is a failure.
- **Depth.** Keep the code background flat. Use `reading-panel` for Overview
  articles and Explain. Use `tactile` for the pressed edge on primary
  and outline buttons, keycaps and the selected Overview or Diff tab.
  The verdict has a subtle semantic tint. The empty detail view pairs the
  Triage mark with branching paths over `dot-grid`. Use `elevated` on dialogs
  and popovers. Respect reduced motion for transitions and `surface-in`.
- **Selection.** Active rail tabs and selected PR rows use a rounded
  `bg-accent/10` fill. Selected PRs use semibold titles and a subtle neutral inset border. Repository and PR
  rows share a raised hover fill, foreground hover text and a focus-visible
  outline. Only selected PRs keep a green fill on hover.
- **Cockpit scale.** Use Instrument Sans (`font-display`) for queue titles
  (14/20, 500), PR headings (26/32, 650) and verdicts (16/24, 600).
  Use the same face for tab and combined scope labels, section labels,
  Overview headings and finding card
  and thread titles. Keep finding bodies in Geist Sans.
  Use 12px queue metadata, 13px UI and 14/23 reading text and review
  summaries. Use 500 for controls and 600 for emphasis and primary actions. Top bands are
  46px, section headings 40px, repository rows 40px, controls 28px and chips 24px.
  Use 16px actions, 14px field glyphs and 12px disclosure chevrons.
- **Radii.** Controls and rows use `rounded-sm` (4px). Floating layers and
  segmented controls use `rounded-md` (6px). Reading panels, findings, verdicts
  and diff files use `rounded-panel` (10px). The windowed detail pane and
  Review bar use `rounded-xl` (12px). Keep avatars and dots round.
  One focus ring (`accent` at 45%) from
  `index.css`; do not re-style focus per component.
- **Shell:** 48px rail holds the static brand mark, the config-driven tabs
  (icon + tooltip, fallback icon for unknown IDs) and Settings at the bottom.
  Every PR tab opens on Repositories and derives counts and scopes from one
  aggregate query per tab. On Repositories, show the total only on the combined
  row. Group the combined deck by repository and show
  the repository filter there. A single repository has no section headings.
  Back restores focus to the previous entry. Changing tabs resets the scope and filters.
  The rail is 48px and the queue clamps 23vw to 264–344px. Below 801px
  show either the queue or detail. Through 540px hide the rail in detail and
  use a 36px rail in the queue. Keep the queue mounted through fullscreen.
  Fullscreen hides both side panels and restores their visibility on exit.
- **Edges.** The macOS title bar, rail and queue share a surface background.
  The detail pane uses canvas. In windowed mode it has 12px corners, a 1px
  line/75 border and a 10px gap at the right and bottom. With the queue visible,
  use the same gap at the top. Center the 24px brand on the queue toolbar,
  leave 8px before the rail tabs and use 18px rail icons. When the queue is hidden,
  leave room above detail for the window controls. Detail fullscreen adds a
  10px gap at the left in windowed mode. Reading panels use surface,
  and the Review bar and file headers use raised. Use 1px line/75 between
  queue and detail and around description articles, Explain,
  diff files (10px radii) and the Review bar (12px). Use spacing within the
  bar. Selection uses accent/10, pressed utilities use neutral fills.
- **PR rows:** Show a subdued green PR icon for ready PRs and a muted draft icon
  for drafts beside titles of up to two lines. Start the metadata line with a 16px
  author avatar on every tab and show the login on hover. The line shows the PR number, last
  update, requested changes and optional linked target. Use one 6px danger dot for
  failing checks and merge conflicts. Show all applicable reasons on hover. Hovering the timestamp reveals the
  opening date. Resolve stacks before local filters and treat them as first class:
  show each PR once, longer branches first, children above parents, keep matching
  paths intact, mute nonmatches and count unique matches. Sort visible stacks and
  singles by latest member update, retaining priority order when no stack is
  visible. Group paths under the base repository. Use the same row styling for
  stacked and standalone PRs and hide default-branch targets. Show non-default
  targets after the PR number with an inline arrow to the visible linked PR number
  or the branch name. In stacks, keep direct targets clickable and draw
  adjacent links between icons. Route longer links around siblings in at most
  two extra lanes. The base row toggles expansion separately from opening the PR.
  Expand up to four members by default. Remember manual choices for the session
  and temporarily reveal filtered paths and selected children. Left and Right
  collapse and expand the focused stack. Skip hidden rows in keyboard navigation.
  The toolbar shows the active scope, count badge, Back and three icon
  controls. Prioritize the repo name over its owner in narrow queues. Search
  switches to a field with a single Close button. Closing search clears the query.
- **Loading.** Use `useDelayedLoading` for pending reads. Keep the shell and
  known metadata visible. After 150ms, show a layout-matched preview using
  `Skeleton` and the shared `skeleton` animation for at least 300ms. Respect
  reduced motion. Show errors immediately. Keep cached content and optimistic
  updates visible. Background updates and post-action refreshes never show
  skeletons or loading indicators. Manual refresh (`Update list` or the toolbar
  refresh) refetches from GitHub and replaces the deck with the skeleton.
- **States:** one `StateView` renders every empty, error and placeholder pane:
  icon, 16px title (20px on the empty detail view), 13px description, optional mono footnote, action and key
  hints. Panes never hand-roll their own empty markup.
- **Review.** Show severity totals with the server verdict and summary, then direct cards for up to
  three findings and a file-grouped index for larger reviews. Prioritize security,
  severity and source order. Keep one file open at most and preserve deliberate collapse
  until the artifact changes. Use 6px dots and quiet inline tints. Blocking
  uses danger, warning syn-number, nitpick syn-type and praise accent. Include
  severity and category in row labels and inline text. A published finding
  jumps to the GitHub comment, with a Pending tag while the review is
  still a draft — and the finding thread is suppressed. Comment threads and
  findings share one frame (`DiffThread`): pinned to the patch scrollport
  (`100cqw`, sticky left) so a long code line never forces a sideways scroll to
  read them. Inline findings use the Triage mark and 13px body text. Pending comments keep their indicator.
  Conversation review entries jump to their thread. Issue comments
  have no diff anchor. A review comment anchors by `path`/`side`/`line`, never
  by the commit it was written at: after a rebase or push the head SHA moves but
  GitHub still resolves the line, and only a null line (`outdated`) takes a
  comment out of the diff while it stays in the conversation. Whether the code
  under it changed is shown, not used for placement: the row compares the line
  the comment was written on (`anchorText`, from its `diff_hunk`) with the line
  at head and marks it `Outdated` (the old line is not rendered); without an
  anchor text, a comment written on a different commit than the head is marked
  the same way. One control after both disclosures publishes all eligible
  findings as a single draft review on GitHub (praise excluded, nothing public
  until the review is submitted); an existing draft is only replaced when the
  user asks, never silently. Previous reviews are expandable in the review bar
  by commit SHA. Their findings are read-only and have no navigation into the
  current diff.
- **PR detail.** The header spans both columns. The source chip copies the
  branch name. Keep the target copy button separate from linked PR navigation.
  Show a picker for multiple matches. Back retraces linked PRs before returning
  to the list. Overview opens first with
  the title, author byline, Description and Explain. Use the same capitalized
  subject in rows and Overview. Keep the original title on hover.
  Show recognized conventional commit prefixes (including scope and breaking
  marker) as muted mono metadata only in Overview. The shared toolbar holds accessible
  Overview and Diff tabs and right-aligned change totals and an eight-segment bar. Overview also shows
  commits, checks and SHA. In both tabs, show failing checks and merge conflicts
  with one danger dot and the same muted reasons as the row tooltip. Hide passing
  or pending checks during conflicts. Prioritize blockers over the SHA, commit count and change bar. In Diff the Files button follows the change totals. Keep both panels mounted. Suspend hidden Diff listeners, measurements
  and jumps. Restore scroll unless a fresh token targets a thread on the full
  diff. Close overlays on jumps. Escape clears confirmation, review form,
  fullscreen and detail in order. Keep Overview, Diff and Review mounted when a PR closes or merges.
  Show progress and completion in the shared header and disable writes.
  Preserve deck position and stack membership until the user accepts a refresh.
  Completed rows use the solid ready icon, purple for merged and red for closed.
  A successful local merge or close leaves the completed PR selected and
  stages a fresh list in the background as a staged list. Completed rows stay
  pinned in place until the user refreshes. Update row details in the accepted
  deck as responses arrive, holding changes to order, buckets and stacks in
  the staged list until Update list or a manual refresh. The changed count
  ignores index shifts from rows entering or leaving and ignores
  stack-internal reorders the rendered stacks already hide. A remote update to
  the selected PR keeps its opened snapshot and diff, marks it `Updated` in the
  detail header and selected row, and Refresh adopts the new head. A remote
  merged or closed state replaces the view read-only immediately. A stacked
  merge waits for open children and for the parent to refresh after a child
  lands, and blocks a child while its parent is merging.
  The content-sized Review bar docks at 1100px (23vw clamped to 286–350px)
  and otherwise opens as a right overlay up to 340px. Keep reviewBarOpen
  across tabs. Scroll the whole aside. Keep draft controls sticky when height permits. Review and Conversation fold separately.
  After a successful publish on a reviewable PR, open the focused draft
  form first with the server comment count and hide the draft action.
- **Diffs.** Keep one scroll with 36px sticky file headers and no fade mask on
  the pane. Jumps scroll the pane directly: file headers land at its top and hunk
  targets land below the sticky header. Diff adds the
  scope selector for comparable checkpoints (read-only checkpoint access),
  the Steps pager in path mode, and one `Files` button. Every view control lives
  in the `Diff options and files` popover: Comments, Code comments off,
  search, file-kind filters, sort, low-focus, one-at-a-time focus and
  walkthrough steps. In Steps mode the pager can wrap to a second line in
  narrow panes. File bodies mount lazily
  when their section nears the viewport (and always for the selected file), with
  a height-estimated placeholder; expanding every file must never mount every
  row. A body stays mounted while scrolling (so an open composer survives) but a
  focus/steps mode change resets that memory, so re-expanding mounts only what
  is on screen. Code is
  syntax-highlighted by the Go sidecar (Chroma): colored, but only desaturated
  `syn-*` tokens from `index.css`, never raw hues in components. Only review severity shares syntax hues.
- **Icons:** `lucide-react`, 14–16px; dense row indicators may use 12px
  (`size-3`). Reuse `Button`, `IconButton`, `Chip`, `MicroLabel`, `Kbd` from
  `src/components/ui.tsx`; do not paste new button class strings.
- **Components:** no styling frameworks, no shadcn/Radix, no CSS-in-JS, no CSS
  files other than `src/index.css`. Build primitives by hand.
  [Base UI](https://base-ui.com) is the only exception and only for accessible
  widgets (dialog, popover, menu, tooltip) when hand-rolling one is genuinely
  risky — always headless and styled by us.
- Give repository and PR rows one Tab stop per list. Up and Down move focus,
  Home and End reach the first and last rows, and Enter opens the focused item.
  Escape dismisses the selection before returning to Repositories. Restore
  focus to the previous repository entry on return.
  Keep single-key Vim shortcuts disabled. Do not build a command palette until
  the core flow works.

## Frontend conventions

- TypeScript strict. No `any`; use `unknown` + narrowing at API boundaries.
- All server data through TanStack Query. Query keys are tuples
  (`["prs", repo, tab]`, `["pr", repo, number]`). Mutations invalidate precisely.
- Zustand only for ephemeral UI state (selected repo, active tab, toggles).
  Never duplicate server data into a store.
- React Context is transport, not ownership. Reach for it when a value crosses
  three or more levels inside one pane (`DiffCommentsContext`), or when several
  direct children read the same loaded object plus its controllers
  (`PRDetailContext`: the PR and its mutation and review controllers). One or
  two scalars stay props: the detail bar takes `repo` and `number` directly.
  The review bar is a direct child, so it takes the loaded `pr`, the review
  artifact and its stale flag, the focus handlers, the inline
  comments and `open`. Mount the loaded
  kind only where the data exists, so the value is non-optional and consumers
  never re-check it. Memoize the value and
  keep its controllers referentially stable; a context change re-renders
  consumers through `memo`. Split contexts by change frequency and keep
  per-interaction values (`draft`, `flash`, `open`) as props. The provider owns
  nothing; state stays in `useState` or the store.
- API calls live in `src/lib/api.ts`; components never `fetch` directly.
- Types come from the generated contract. `src/lib/types.ts` re-exports them
  under the names the app uses; OpenAPI covers every server response and request
  shape now, and local types remain only for shapes it does not describe (the
  shell handshake and `Repo`). Never hand-write a response shape; change the Go
  type and run `make api`. Never edit `src/lib/generated` by hand.
- Components: named exports. Type props inline in the component's parameter
  list (`function Row({ id }: { id: string })`); never add a separate `XProps`
  type for one component. A named props type is only for a shape shared by more
  than one component. For feature components and their wrappers, declare the
  props each component owns. Avoid deriving one component's contract from
  another with `ComponentProps`, `Pick`, or `Omit`. Pass props as named JSX
  attributes, repeating shared attributes across conditional branches when
  needed. Inline existing `XProps` declarations when editing their
  file. Semantic HTML first. A file may hold a parent component with its
  private children, or a component with its private helpers; name the file
  after what it exports, not after the category the parts belong to. Put the
  exported component first: private helpers and child components follow it,
  ordered by importance, so the thing the file exists for is the first thing
  read.
- Tailwind classes sorted by ESLint and Prettier; do not hand-order them.
- Class strings are checked by `eslint-plugin-tailwindcss` against
  `src/index.css` (`settings.tailwindcss.cssConfigPath`). It enforces class order,
  canonical spelling (`size-7`, not `h-7 w-7`), shorthand, non-conflicting and
  non-negative-arbitrary classes, and it flags arbitrary values that a spacing
  utility already covers (`w-85`, not `w-[340px]`). `cx` is registered as a
  parsed function. It reads JSX attributes and function calls only, so class
  strings in plain module constants are unchecked. `bun run fix` applies the
  fixes.

## Verification

`bun run fix`, `bun run typecheck`, `bun run test`. Lint results are cached in
`node_modules/.cache/eslint`, and the cache does not track `src/index.css`,
which the Tailwind rules read — run `make clean` after editing theme tokens if a
class warning looks stale (`make check` drops the cache when the CSS is newer).

Tests use Bun's runner with happy-dom and Testing Library. `src/test/setup.ts`
registers the DOM; `src/test/fixtures.ts` builds contract objects. Test
behavior, not source text, and mock `src/lib/api` per file when a component
fetches data.
