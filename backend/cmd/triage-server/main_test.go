package main

import (
	"context"
	"os"
	"sync/atomic"
	"testing"
	"time"
)

func TestStartupParentPIDPrefersTheSpawner(t *testing.T) {
	t.Setenv(parentPIDEnv, "4242")
	if got := startupParentPID(); got != 4242 {
		t.Fatalf("startupParentPID() = %d, want 4242", got)
	}
}

func TestStartupParentPIDFallsBackToTheKernel(t *testing.T) {
	t.Setenv(parentPIDEnv, "")
	if got := startupParentPID(); got != os.Getppid() {
		t.Fatalf("startupParentPID() = %d, want %d", got, os.Getppid())
	}
}

func TestWatchParentReportsReparenting(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var current atomic.Int64
	current.Store(4242)
	gone := watchParent(ctx, 4242, func() int { return int(current.Load()) }, time.Millisecond)
	current.Store(1)

	select {
	case <-gone:
	case <-time.After(time.Second):
		t.Fatal("watchParent did not report the reparented sidecar")
	}
}

func TestWatchParentStaysQuietWhileTheParentLives(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	gone := watchParent(ctx, 4242, func() int { return 4242 }, time.Millisecond)

	select {
	case <-gone:
		t.Fatal("watchParent reported a live parent as gone")
	case <-time.After(20 * time.Millisecond):
	}
}
