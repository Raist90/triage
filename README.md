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

Two optional CLIs:

- `sem` adds semantic diff annotations. Without it the app falls back to a plain
  unified diff.
- `claude` enables the Explain action. Without it the PR tab has no AI panel.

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

   `repoPaths` maps a tracked repo to its local checkout, which automatic review
   reads. Values must be absolute; a leading `~` expands to your home directory.
   Entries for repos not listed in `repos` are ignored. Empty or relative paths
   are dropped and named in Settings, like malformed repo entries.

   Settings shows the config file path and any parse error. Invalid entries are
   dropped and reported there instead of stopping the app.

## Commands

Run them from the repo root with `make`:

| Command            | What it does                                        |
| ------------------ | --------------------------------------------------- |
| `make app`         | Go sidecar + Tauri desktop shell                    |
| `make dev`         | Go sidecar + Vite in a browser                      |
| `make check`       | typecheck, lint, `go build`, `go vet`               |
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
`git`, `gh`, `sem`, `claude` and `opencode` are found even from a Finder launch.
Startup logs `git_available`, `sem_available`, `claude_available` and
`opencode_available`; check them when a tool silently disables.

Raw scripts, for debugging one side:

```sh
bun run tauri dev     # desktop shell, needs the Go server running
bun run dev           # Vite only
bun run backend:dev   # Go sidecar only
bun run typecheck
bun run test          # frontend tests (Bun + happy-dom)
bun run lint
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
  internal/api/       routes and response types
  internal/github/    GitHub GraphQL and REST
  internal/diff/      diff parsing, highlighting, sem annotations
  internal/actions/   Explain action, prompt, artifacts
  internal/config/    config file, defaults, tokens
  internal/cache/     on-disk response cache
src-tauri/            Tauri shell
```

The Go sidecar binds `127.0.0.1` on a random port and prints one handshake line
(`{"port":...,"token":...}`) on stdout. Every request needs that bearer token.
Tokens stay in the Go process and never reach the webview.

## Plugins

Only `@tauri-apps/plugin-opener` is installed. Add more with:

```sh
bun add @tauri-apps/plugin-store
cd src-tauri && cargo add tauri-plugin-store
```

Then register the Rust plugin in `src-tauri/src/lib.rs` and allow its
permissions in `src-tauri/capabilities/default.json`.
