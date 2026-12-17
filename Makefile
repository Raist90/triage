SHELL := /bin/sh
BUN ?= bun
GO ?= go
HANDSHAKE := $(HOME)/.triage/dev-handshake.json
ESLINT_CACHE := node_modules/.cache/eslint
RUST_TRIPLE := $(shell rustc -vV 2>/dev/null | awk '/^host:/ {print $$2}')
SIDECAR := src-tauri/binaries/triage-server-$(RUST_TRIPLE)
APP_BUNDLE := src-tauri/target/release/bundle/macos/Triage.app

.DEFAULT_GOAL := help

.PHONY: help install backend frontend dev app check test test-frontend test-backend fix build sidecar bundle install-app clean api spec types verify-api

help: ## show available targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z_-]+:.*## / {printf "  %-10s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## install frontend dependencies
	$(BUN) install

api: spec types ## regenerate openapi.json and the frontend types

spec: ## regenerate openapi.json from the Go routes
	$(BUN) run api:spec

types: ## regenerate src/lib/generated from openapi.json
	$(BUN) run api:types

verify-api: ## fail when openapi.json or generated types are stale
	$(BUN) run api
	@git diff --exit-code openapi.json src/lib/generated

backend: ## run the Go sidecar on its own
	$(BUN) run backend:dev

frontend: ## run Vite on its own (browser)
	$(BUN) run dev

dev: ## run backend + frontend (browser)
	@set -m; $(BUN) run backend:dev & backend=$$!; \
	trap 'kill -- -$$backend 2>/dev/null' EXIT INT TERM; \
	$(BUN) run dev

app: ## run backend + Tauri desktop shell
	$(MAKE) sidecar
	@set -m; $(BUN) run backend:dev & backend=$$!; \
	trap 'kill -- -$$backend 2>/dev/null' EXIT INT TERM; \
	$(BUN) run tauri dev

check: verify-api ## typecheck, lint, knip, go build + vet, contract freshness
	@set -e; \
	if [ src/index.css -nt $(ESLINT_CACHE) ]; then rm -f $(ESLINT_CACHE); fi; \
	$(BUN) run typecheck & p1=$$!; \
	$(BUN) run lint & p2=$$!; \
	$(BUN) run knip & p3=$$!; \
	(cd backend && $(GO) build ./... && $(GO) vet ./...) & p4=$$!; \
	status=0; \
	wait $$p1 || status=1; \
	wait $$p2 || status=1; \
	wait $$p3 || status=1; \
	wait $$p4 || status=1; \
	exit $$status

test: test-frontend test-backend ## run frontend and Go tests

test-frontend: ## run frontend tests
	$(BUN) run test

test-backend: ## run Go tests
	cd backend && $(GO) test ./...

fix: ## ESLint --fix + Prettier write
	$(BUN) run fix
	$(BUN) run format

build: ## build frontend bundle, Go binary and staged sidecar
	$(BUN) run build
	$(MAKE) sidecar

sidecar: ## build the Go sidecar for the host triple and stage it for Tauri
	@test -n "$(RUST_TRIPLE)" || { echo "rustc not found; cannot stage the sidecar" >&2; exit 1; }
	mkdir -p src-tauri/binaries
	cd backend && $(GO) build -o triage-server ./cmd/triage-server
	cp backend/triage-server "$(SIDECAR)"

bundle: ## build a release Triage.app with the bundled sidecar
	$(MAKE) sidecar
	$(BUN) run tauri build --bundles app

install-app: bundle ## replace /Applications/Triage.app with a fresh build and relaunch
	@test -d "$(APP_BUNDLE)" || { echo "missing $(APP_BUNDLE); run make bundle first" >&2; exit 1; }
	@test -w /Applications || { echo "/Applications is not writable; use an admin account" >&2; exit 1; }
	-osascript -e 'tell application "Triage" to quit' >/dev/null 2>&1
	@i=0; while pgrep -f "/Applications/Triage.app/Contents/MacOS/" >/dev/null; do \
		i=$$((i+1)); \
		if [ $$i -ge 100 ]; then \
			echo "Triage is still running; quit it and rerun make install-app" >&2; \
			exit 1; \
		fi; \
		sleep 0.1; \
	done
	rm -rf /Applications/Triage.app
	ditto "$(APP_BUNDLE)" /Applications/Triage.app
	open /Applications/Triage.app

clean: ## remove build artifacts and dev handshake
	rm -rf dist backend/triage-server src-tauri/binaries $(HANDSHAKE) $(ESLINT_CACHE)
