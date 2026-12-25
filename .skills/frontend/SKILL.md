---
name: frontend
description: Use when editing React/TypeScript UI under src/ — Tailwind theme tokens and color roles, the six-size type scale, Geist fonts, gradients, spacing and chrome sizes, pane layout and fullscreen, diff rendering, and TanStack Query / Zustand / src/lib/api.ts data-flow conventions. Also use for src/index.css theme changes.
---

# Frontend

Applies to `src/` (React webview). The Rust in `src-tauri/` is thin glue; see
`backend` for anything that crosses the HTTP contract.

## UI rules

Dark, quiet cockpit. Dense, aligned, low-chrome. The PR list and the PR detail
stay side by side; reviewing is the only flow that matters.

- **Type: Geist Sans + Geist Mono** (`src/index.css`, bundled woff2, OFL). Use the
  six-size scale only: `text-micro` 10, `text-meta` 12, `text-ui` 13,
  `text-prose` 14, `text-lead` 16, `text-title` 20, plus `text-code` 12/20 for
  code. Weights are 400 and 500 only.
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
- **Accent: one green** (`accent`) for active rail, selection rails, dots,
  primary action, focus. **Danger red** is semantic only: failing checks and
  deletions. No other hues in chrome. Status color marks exceptions and
  decisions, not defaults: passing checks and pending states stay neutral,
  accent is an approval or the next action, danger is a failure.
- **Flat surfaces, no gradients.** There are no lighting utilities: no glow,
  wash, seam, dot grid, shimmer or lit fill. Use solid color roles and 1px
  `line` borders. `elevated` is one flat `raised` fill, a 1px `line-strong`
  border and one soft shadow on dialogs and popovers. Active rail tabs,
  selected list rows and selected repo options use a rounded `bg-accent/10`
  fill with normal foreground text. Cursor and hover
  rows are `surface/60`. Loading skeletons are flat `surface` bars; the
  connected dot is static. Keep only `surface-in`, `fade-*` and `row-fill`.
- **Spacing: 4 / 8 / 12 / 16 / 24 / 32 only.** No `py-1.5`, `py-2.5`, `gap-3.5`,
  `px-5`. Chrome heights: one 44 top band (rail, list toolbar, detail bar),
  40 diff strip, 36 Context row, 28 controls, 24 chips, 40 list row. Widths: 48
  rail, 340 PR list, 300 review bar (at `wide`).
- **Radii:** `rounded-sm` controls (4px), `rounded-md` dialog (6px). Both are
  declared in px in `@theme` so ESLint maps a `rounded-[4px]` back to the token.
  One focus ring (`accent` at 45%) from
  `index.css`; do not re-style focus per component.
- **Shell:** 48px rail holds the static brand mark, the config-driven tabs
  (icon + tooltip, fallback icon for unknown IDs) and Settings at the bottom.
  There is no sidebar column; repo scope lives in the list toolbar as a flat
  `elevated` picker with search and roving options. Then the PR list and detail.
  Detail is a sibling pane, never a route. Below `cockpit` (1180px) the detail
  covers the list. The list stays mounted so cursor and scroll survive.
  Pane boundaries are solid 1px `line` borders. Row-like hovers use `surface/60`;
  controls fill with `surface`.
- **Fullscreen:** toggled only by the icon button in the 44px detail bar, no key
  binding. It hides the rail and PR list; the list is hidden, not
  unmounted, so leaving fullscreen restores its cursor and scroll. The review
  bar keeps its normal rules and the main pane gets the full width.
- **No card soup.** Prose, comments and metadata use one surface plus 1px
  `border-line` rules. Only the diff and dialogs get a box.
- **PR rows:** single-line rows show the PR number, title, optional linked
  target and timestamp. Ready and Drafts use the same label and count. The
  deck keeps its priority order within each section. The toolbar shows the
  tab, count, repo and three icon controls, and gives search the entire band
  while it is open.
- **States:** one `StateView` renders every empty, error and placeholder pane:
  icon, 16px title, 13px description, optional mono footnote, action and key
  hints. Panes never hand-roll their own empty markup.
- **Review:** the verdict is the headline (`text-lead`, accent or danger),
  followed by a proportional severity strip. The bar lists one index row per
  finding (`path:line`, 2px severity rail, title); clicking it jumps to the
  diff. Every finding renders as a thread under its diff line with the same
  2px rail. Once published, that line shows the GitHub comment instead — the
  author's avatar, the comment body, and a `Pending` tag while the review is
  still a draft — and the finding thread is suppressed. Comment threads and
  findings share one frame (`DiffThread`): pinned to the patch scrollport
  (`100cqw`, sticky left) so a long code line never forces a sideways scroll to
  read them, with bodies at the same 12px measure and a 2px rail (accent while
  pending). Conversation review entries jump to their thread; issue comments
  have no diff anchor. A review comment anchors by `path`/`side`/`line`, never
  by the commit it was written at: after a rebase or push the head SHA moves but
  GitHub still resolves the line, and only a null line (`outdated`) takes a
  comment out of the diff while it stays in the conversation. Whether the code
  under it changed is shown, not used for placement: the row compares the line
  the comment was written on (`anchorText`, from its `diff_hunk`) with the line
  at head and marks it `Outdated` (the old line is not rendered); without an
  anchor text, a comment written on a different commit than the head is marked
  the same way. One control under
  the index publishes the
  findings as a single draft review on GitHub (praise excluded, nothing public
  until the review is submitted); an existing draft is only replaced when the
  user asks, never silently. Previous reviews are expandable in the review bar
  by commit SHA. Their findings are read-only and have no navigation into the
  current diff.
- **PR detail:** open PRs are one screen, not places or tabs. 44px detail bar
  (icon-only back, mono `repo#number`, mono `branch → baseBranch`, owner review
  checkpoint, labeled `Review` toggle, fullscreen, and one overflow menu that
  holds Open on GitHub plus Manage actions) → a collapsed 36px Context row
  (stored entries or PR body fallback, expands in place) → the 40px diff strip
  → one scrolling diff. A fixed 300px review bar holds the review section,
  verdict, counts and finding index, then conversation and explanation. Section
  headers use one `MicroLabel`; GitHub review state appears only when it
  differs from the verdict. Harnesses drive reviews and explanations; the bar
  shows read-only artifacts (via MCP, optional signature, time) and one-line
  empty states, with no run, cancel or model controls. At `wide` (1400px) the
  bar starts open as a dock; below it starts closed and opens as a 300px right
  overlay below the detail bar. `reviewBarOpen` is the single state at every
  width and the bar stays mounted while toggled. No PR title, author, briefing
  or footer links. The review form mounts at the top of the bar when open.
  Escape precedence: confirmation → review form → Context → fullscreen →
  close. Conversation is chronological ascending and does not repeat the PR
  body. Merged/closed PRs keep the `PRSummary` receipt.
- **Diffs:** one scroll, no file rail. Every file is a sticky 44px header (path,
  +/−), collapsible, with `j`/`k` moving between headers and opening the landed
  file. The 40px strip owns the PR-level facts (files, +/−, commits, checks,
  head SHA), the diff scope selector while a review checkpoint is comparable,
  the Steps pager in path mode, and one `Files` button. Every view control lives
  in the `Diff options and files` popover: Comments, Code comments off,
  Cosmetic files, search, file-kind filters, sort, low-focus, one-at-a-time
  focus, walkthrough steps and the semantic map toggle (off by default). In
  Steps mode the pager can wrap to a second line in narrow panes. Semantic diff runs via `sem` only when enabled
  in Settings under Experimental;
  fall back to a plain unified diff. Never fail a review flow because `sem` is
  absent. Semantic changes stay as a per-hunk chip that opens the entity rows
  on demand; never as always-on rows above the code. File bodies mount lazily
  when their section nears the viewport (and always for the selected file), with
  a height-estimated placeholder; expanding every file must never mount every
  row. A body stays mounted while scrolling (so an open composer survives) but a
  focus/steps mode change resets that memory, so re-expanding mounts only what
  is on screen. Code is
  syntax-highlighted by the Go sidecar (Chroma): colored, but only desaturated
  `syn-*` tokens from `index.css`, never raw hues in components. Chrome stays
  hue-free.
- **Icons:** `lucide-react`, 14–16px; dense row indicators may use 12px
  (`size-3`). Reuse `Button`, `IconButton`, `Chip`, `MicroLabel`, `Kbd` from
  `src/components/ui.tsx`; do not paste new button class strings.
- **Components:** no styling frameworks, no shadcn/Radix, no CSS-in-JS, no CSS
  files other than `src/index.css`. Build primitives by hand.
  [Base UI](https://base-ui.com) is the only exception and only for accessible
  widgets (dialog, popover, menu, tooltip) when hand-rolling one is genuinely
  risky — always headless and styled by us.
- Keyboard-first where cheap: `j`/`k` move the list cursor and open that pull
  request, `Esc` closes. Do not build a command palette until the core flow
  works.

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
  and explain artifacts with their stale flags, the focus handlers, the inline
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
