package rebase

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestRunCodex(t *testing.T) {
	dir := t.TempDir()
	bin := t.TempDir()
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	t.Setenv("GITHUB_TOKEN", "sidecar-secret")
	t.Setenv("LINEAR_API_KEY", "sidecar-secret")
	t.Setenv("TRIAGE_TOKEN", "sidecar-secret")
	script := `#!/bin/sh
set -eu
[ -z "${GITHUB_TOKEN-}${LINEAR_API_KEY-}${TRIAGE_TOKEN-}" ]
[ "$*" = 'exec --model gpt-6.2-sol --json --sandbox workspace-write -c approval_policy="never" -c sandbox_workspace_write.network_access=false -' ]
pwd > launch-dir
cat > prompt
printf '%s\n' '{"type":"thread.started","thread_id":"test-session"}'
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"Rebase result"}}'
printf '%s\n' 'Runner diagnostic' >&2
exit 3
`
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	var session string
	var log testLog
	prompt := "Rebase acme/web#7 onto release/2.x"
	err := run(dir, prompt, nil, func(id string) { session = id }, &log)
	if err == nil || !strings.Contains(err.Error(), "exit status 3") {
		t.Fatalf("Run error = %v", err)
	}
	if session != "test-session" || !strings.Contains(log.buffer.String(), "Rebase result") ||
		!strings.Contains(log.buffer.String(), "Runner diagnostic") {
		t.Fatalf("session = %q, log = %q", session, log.buffer.String())
	}
	got, err := os.ReadFile(filepath.Join(dir, "prompt"))
	if err != nil || string(got) != prompt {
		t.Fatalf("prompt = %q, err = %v", got, err)
	}
	got, err = os.ReadFile(filepath.Join(dir, "launch-dir"))
	// macOS may print the physical path for the temporary directory.
	actualDir, pathErr := filepath.EvalSymlinks(strings.TrimSpace(string(got)))
	expectedDir, expectedErr := filepath.EvalSymlinks(dir)
	if err != nil || pathErr != nil || expectedErr != nil || actualDir != expectedDir {
		t.Fatalf("launch dir = %q, want %q (read error %v)", got, dir, err)
	}
}

type testLog struct {
	buffer bytes.Buffer
	mu     sync.Mutex
}

func (l *testLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buffer.Write(p)
}
