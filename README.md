<p align="center">
  <img src="src/assets/brand/app-icon.svg" width="96" height="96" alt="Triage app icon" />
</p>

# Triage

macOS desktop app for GitHub pull request review. It collects the PRs you own,
the ones awaiting your review, and everything open in the repos you track, then
opens a diff view with inline comments.

![Triage review workspace](docs/screenshot.png)

## Stack

- **Tauri 2** (Rust): window shell and process supervision
- **React 19 + TypeScript**: UI (`src/`)
- **Vite 8**: dev server and bundler
- **Tailwind CSS 4**: via `@tailwindcss/vite`, theme in `src/index.css`
- **Go**: local sidecar (`backend/`), the only process that talks to GitHub and
  Linear
- **TanStack Query + Zustand**: server state and UI state
- **Bun**: package manager and script runner

## Requirements

macOS 10.15+, Xcode Command Line Tools, Rust stable, Go 1.25+, Bun ≥ 1.3.

```sh
xcode-select --install
curl -fsSL https://bun.sh/install | bash
```

Optional setup:

- `sem` adds semantic diff annotations. Without it the app falls back to a plain
  unified diff.
- A harness (such as Claude Code or OpenCode) connected to `triage-server mcp`
  drives review and explanation; Triage displays the validated artifacts and
  publishes findings to a draft.

## Setup

1. Install dependencies.

   ```sh
   bun install
   ```

2. Create the token file. Copy the keys from `.env.example`, then fill them in.

   ```sh
   mkdir -p ~/.triage && chmod 700 ~/.triage
   install -m 600 .env.example ~/.triage/.env
   ```

   The Go sidecar reads `~/.triage/.env` first, so a Finder-launched app finds
   it. For development it also falls back to the repo-root `.env`, found by
   walking up from wherever the process starts. The home file wins per key and
   the repo file fills any key the home file leaves empty. Only `.env.example`
   is committed.

   `GITHUB_TOKEN` can stay empty if `gh` is installed and authenticated, since
   the Go sidecar falls back to `gh auth token`. Linear has no fallback, so
   `LINEAR_API_KEY` must be set or the Linear panel stays empty.

3. Start the app.

   ```sh
   make app
   ```

4. Add your repositories. The first launch creates `~/.triage/config.json`.
   Edit it and restart the app:

   ```json
   {
     "user": { "login": "", "name": "" },
     "repos": ["owner/name", "another/repo"],
     "repoPaths": { "owner/name": "~/Projects/name" },
     "linear": { "teamKeys": ["ENG"] }
   }
   ```

   `repoPaths` maps a tracked repo to its local checkout, which harness-driven
   review checks out in a disposable worktree. Values must be absolute; a leading `~` expands to your home directory.
   Entries for repos not listed in `repos` are ignored. Empty or relative paths
   are dropped and named in Settings, like malformed repo entries.

   Settings shows the config file path and any parse error. Invalid entries are
   dropped and reported there instead of stopping the app.

## Background rebases (PoC)

Set the tracked repository's local checkout in `repoPaths`. In Settings, choose
Runner and enter an absolute executable path. For Codex, run `which codex` to
find the path and enter these arguments, one per line.

```text
exec
--ephemeral
--approve-for-me
--model
gpt-6.2-sol
-
```

Sign in to the CLI separately. Approve only a trusted command. Triage runs it
as your user in that checkout. It can read local files and credentials, and
its output appears in Job details. CLI permissions can still block Git or
network access.

On a conflicting same-repository PR you authored, **Rebase and update branch**
authorizes the runner to resolve conflicts and push with a lease. Triage tracks
one run at a time until the next run or restart. Keep the app open. If the
runner exits without a confirmed head change, use **Refresh PR** and inspect
the branch before retrying. There is no automatic rollback.

## Commands

Run them from the repo root with `make`:

| Command            | What it does                                        |
| ------------------ | --------------------------------------------------- |
| `make app`         | Go sidecar + Tauri desktop shell                    |
| `make dev`         | Go sidecar + Vite in a browser                      |
| `make check`       | typecheck, lint, knip, `go build`, `go vet`         |
| `make test`        | frontend and Go tests                               |
| `make fix`         | ESLint `--fix` and Prettier write                   |
| `make build`       | frontend bundle, Go binary and staged sidecar       |
| `make bundle`      | release `Triage.app` with the sidecar inside        |
| `make install-app` | build, replace `/Applications/Triage.app`, relaunch |
| `make clean`       | remove build artifacts and the dev handshake file   |

## Install as a macOS app

`make install-app` builds `Triage.app` with the Go sidecar inside, quits a
running copy, removes `/Applications/Triage.app`, copies the new bundle with
`ditto`, and opens it. Run it after `git pull` to pick up changes.

Replacing the app does not touch `~/.triage`, so config, cache, artifacts and
worktrees survive. The bundle identifier stays `com.triage.app`, so macOS treats
the replacement as the same app.

The app resolves your login shell's `PATH` before starting the sidecar, so
`git`, `gh` and `sem` are found even from a Finder launch. Startup logs
`git_available` and `sem_available`; check them when a tool silently degrades.

Raw scripts, for debugging one side:

```sh
bun run tauri dev     # desktop shell, needs the Go server running
bun run dev           # Vite only
bun run backend:dev   # Go sidecar only
bun run typecheck
bun run test          # frontend tests (Bun + happy-dom)
bun run lint
bun run knip          # unused files, exports and dependencies
```

Go checks:

```sh
cd backend && go build ./... && go vet ./... && go test ./...
```

## Layout

```
src/                  React app
  components/         presentational components
  features/prs/       PR list, detail, diff, review flows
  lib/                api client, types, utils
  stores/             Zustand UI state
backend/              Go module
  cmd/triage-server/  entrypoint, handshake, HTTP server
  internal/api/       routes, response types and MCP tool handlers
  internal/github/    GitHub GraphQL and REST
  internal/diff/      diff parsing, highlighting, sem annotations
  internal/mcp/       JSON-RPC subset and stdio bridge
  internal/review/    review brief, guide and finding validation
  internal/worktree/  disposable review checkouts
  internal/contextstore/ per-PR context entries
  internal/runtimefile/  loopback runtime handshake
  internal/actions/   artifact store
  internal/config/    config file, defaults, tokens
  internal/cache/     on-disk response cache
src-tauri/            Tauri shell
```

The Go sidecar binds `127.0.0.1` on a random port and prints one handshake line
(`{"port":...,"token":...}`) on stdout. Every request needs that bearer token,
and the same handshake is written to `~/.triage/runtime.json` (mode `0600`) for
the `triage-server mcp` stdio bridge a harness runs. Provider tokens stay in
the Go process and never reach the webview; the local handshake token is kept
in the owner-only `0600` runtime file.

Connect a harness with the command:

```sh
/path/to/triage-server mcp
```

## Plugins

Only `@tauri-apps/plugin-opener` is installed. Add more with:

```sh
bun add @tauri-apps/plugin-store
cd src-tauri && cargo add tauri-plugin-store
```

Then register the Rust plugin in `src-tauri/src/lib.rs` and allow its
permissions in `src-tauri/capabilities/default.json`.
