// Command triage-server is Triage's local Go sidecar: it binds a random loopback
// port, prints one handshake line on stdout, and serves the webview API behind a
// per-process bearer token.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/api"
	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/contextstore"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/runtimefile"
	"github.com/Raist90/triage/backend/internal/worktree"
)

const (
	shutdownTimeout    = 5 * time.Second
	parentPollInterval = time.Second
	parentPIDEnv       = "TRIAGE_PARENT_PID"
	tokenBytes         = 32
)

type handshake struct {
	Port  int    `json:"port"`
	Token string `json:"token"`
}

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
	if len(os.Args) > 1 && os.Args[1] == "mcp" {
		if err := runMCP(logger); err != nil {
			logger.Error("triage-server mcp failed", "err", err)
			os.Exit(1)
		}
		return
	}
	if err := run(logger, startupParentPID()); err != nil {
		logger.Error("triage-server failed", "err", err)
		os.Exit(1)
	}
}

// startupParentPID is the process the sidecar must not outlive. The app passes
// its own pid so a death during sidecar startup is still detected; dev runs
// fall back to the kernel's answer.
func startupParentPID() int {
	if raw := os.Getenv(parentPIDEnv); raw != "" {
		if pid, err := strconv.Atoi(raw); err == nil && pid > 1 {
			return pid
		}
	}
	return os.Getppid()
}

func run(logger *slog.Logger, parentPID int) error {
	handshakePath := flag.String("handshake-file", "", "write the handshake JSON to this path (mode 0600) and remove it on shutdown")
	dumpOpenAPI := flag.Bool("openapi", false, "print the OpenAPI document to stdout and exit; binds nothing and reads no config")
	flag.Parse()

	if *dumpOpenAPI {
		return printOpenAPI()
	}

	token, err := newToken()
	if err != nil {
		return err
	}

	cfgPath, err := config.DefaultPath()
	if err != nil {
		return err
	}
	cfg := config.Load(cfgPath)
	if cfg.Problem != "" {
		logger.Error("config file problem", "path", cfgPath, "err", cfg.Problem)
	}
	tokens := config.LoadTokens()

	claudePath, _ := exec.LookPath("claude")
	opencodePath, opencodeConfigDir := setupOpencode(logger)
	gitPath, _ := exec.LookPath("git")
	semPath, _ := exec.LookPath("sem")

	cacheDir, err := cache.DefaultDir()
	if err != nil {
		return err
	}
	store := cache.New(cacheDir)
	gh := github.NewClient(tokens.GitHub)

	artifactDir, err := actions.DefaultDir()
	if err != nil {
		return err
	}
	artifacts := actions.NewStore(artifactDir)

	contextDir, err := contextstore.DefaultDir()
	if err != nil {
		return err
	}
	contexts := contextstore.NewStore(contextDir)

	runner := actions.New(cfg.Actions, artifacts, claudePath, opencodePath, opencodeConfigDir, logger)
	defer runner.Shutdown()

	worktreeRoot, err := worktree.DefaultRoot()
	if err != nil {
		return err
	}
	worktrees := worktree.New(worktreeRoot, logger)
	if cleared, err := worktrees.Prune(context.Background(), cfg.Repos); err != nil {
		logger.Warn("startup worktree prune failed", "err", err)
	} else if cleared > 0 {
		logger.Info("pruned leftover worktrees", "count", cleared)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("listen on loopback: %w", err)
	}
	defer listener.Close()

	port, ok := listener.Addr().(*net.TCPAddr)
	if !ok {
		return errors.New("listener has no TCP address")
	}

	line, err := json.Marshal(handshake{Port: port.Port, Token: token})
	if err != nil {
		return fmt.Errorf("encode handshake: %w", err)
	}

	if *handshakePath != "" {
		if err := writeHandshakeFile(*handshakePath, line); err != nil {
			return err
		}
		defer os.Remove(*handshakePath)
	}

	runtimePath, err := runtimefile.DefaultPath()
	if err != nil {
		return err
	}
	if err := runtimefile.Write(runtimePath, runtimefile.File{Port: port.Port, Token: token, PID: os.Getpid()}); err != nil {
		return err
	}
	defer func() {
		if err := runtimefile.RemoveOwned(runtimePath, os.Getpid()); err != nil {
			logger.Warn("runtime file cleanup failed", "err", err)
		}
	}()

	server := &http.Server{
		Handler:           api.NewServer(cfg, store, gh, runner, artifacts, contexts, worktrees, token, logger).Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	logger.Info("triage-server listening",
		"port", port.Port,
		"config_path", cfg.Source,
		"env_file", tokens.Source,
		"repos", len(cfg.Repos),
		"github_configured", tokens.GitHub != "",
		"linear_configured", tokens.Linear != "",
		"git_available", gitPath != "",
		"sem_available", semPath != "",
		"claude_available", claudePath != "",
		"opencode_available", opencodePath != "",
		"worktree_root", worktreeRoot,
	)

	// Exactly one stdout line: the handshake Tauri parses.
	fmt.Println(string(line))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// A GUI app killed by a signal (or a crash) cannot send SIGTERM to its
	// sidecar. Watch for the reparent to launchd that the kernel performs when
	// the app dies, so the sidecar does not outlive it holding the port and the
	// only token that could reach it.
	parentGone := watchParent(ctx, parentPID, os.Getppid, parentPollInterval)

	serveErr := make(chan error, 1)
	go func() {
		serveErr <- server.Serve(listener)
	}()

	select {
	case err := <-serveErr:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	case <-parentGone:
		logger.Warn("parent process exited; shutting down")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	// Kill Claude children before waiting for HTTP handlers so SSE streams and
	// shutdown do not deadlock.
	runner.Shutdown()
	if err := server.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	return nil
}

// watchParent closes its channel when the sidecar has been reparented, which is
// what the kernel does to a child whose parent exits without stopping it. It
// takes the process id to compare against and a reader for the current parent,
// so tests can drive the transition without forking.
func watchParent(ctx context.Context, initial int, ppid func() int, interval time.Duration) <-chan struct{} {
	gone := make(chan struct{})
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if ppid() != initial {
					close(gone)
					return
				}
			}
		}
	}()
	return gone
}

// printOpenAPI writes the generated contract to stdout. It registers the same
// routes as the running server with nil dependencies, so it binds no port and
// reads no config file, token or provider credentials.
func printOpenAPI() error {
	server := api.NewServer(config.Default(), nil, nil, nil, nil, nil, nil, "", nil)
	data, err := json.MarshalIndent(server.OpenAPI(), "", "  ")
	if err != nil {
		return fmt.Errorf("encode openapi: %w", err)
	}
	if _, err := os.Stdout.Write(append(data, '\n')); err != nil {
		return fmt.Errorf("write openapi: %w", err)
	}
	return nil
}

// newToken returns a fresh 32-byte hex bearer token.
func newToken() (string, error) {
	buf := make([]byte, tokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate auth token: %w", err)
	}
	return hex.EncodeToString(buf), nil
}

// setupOpencode makes the app-owned review agent available. The CLI silently
// falls back to its default, unrestricted agent when the id is unknown, so a
// failed or unverifiable config disables the backend instead.
func setupOpencode(logger *slog.Logger) (string, string) {
	path, err := exec.LookPath("opencode")
	if err != nil {
		return "", ""
	}
	dir, err := actions.DefaultOpencodeDir()
	if err != nil {
		logger.Warn("opencode config dir unavailable", "err", err)
		return "", ""
	}
	if err := actions.EnsureOpencodeConfig(dir); err != nil {
		logger.Warn("opencode config write failed", "err", err)
		return "", ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	if err := actions.VerifyOpencodeVersion(ctx, path); err != nil {
		logger.Warn("opencode version unsupported", "err", err)
		return "", ""
	}
	if err := actions.VerifyOpencodeAgent(ctx, path, dir); err != nil {
		logger.Warn("opencode review agent unavailable", "err", err)
		return "", ""
	}
	return path, dir
}

// writeHandshakeFile replaces path with a 0600 file containing line.
func writeHandshakeFile(path string, line []byte) error {
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("remove stale handshake file: %w", err)
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("create handshake file: %w", err)
	}
	if _, err := f.Write(line); err != nil {
		f.Close()
		os.Remove(path)
		return fmt.Errorf("write handshake file: %w", err)
	}
	if err := f.Close(); err != nil {
		os.Remove(path)
		return fmt.Errorf("write handshake file: %w", err)
	}
	return nil
}
