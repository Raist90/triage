package main

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/runtimefile"
)

// runMCP starts the stdio bridge. stdout carries only newline-delimited
// JSON-RPC frames; logs stay on stderr. The bridge re-reads the runtime file on
// every call so a restarted sidecar recovers without restarting the harness.
func runMCP(logger *slog.Logger) error {
	runtimePath, err := runtimefile.DefaultPath()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	endpoint := func() (mcp.Endpoint, error) {
		file, err := runtimefile.Read(runtimePath)
		if err != nil {
			return mcp.Endpoint{}, err
		}
		return mcp.Endpoint{Port: file.Port, Token: file.Token}, nil
	}
	logger.Info("triage mcp bridge starting", "runtime_file", runtimePath)
	if err := mcp.ServeStdio(ctx, os.Stdin, os.Stdout, endpoint); !errors.Is(err, context.Canceled) {
		return err
	}
	return nil
}
