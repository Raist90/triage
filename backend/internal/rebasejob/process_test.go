package rebasejob

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/Raist90/triage/backend/internal/runner"
)

func TestRunCommand(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"GITHUB_TOKEN", "LINEAR_API_KEY", "TRIAGE_TOKEN", "UNRELATED"} {
		t.Setenv(name, "private")
	}
	script := `test -z "$GITHUB_TOKEN$LINEAR_API_KEY$TRIAGE_TOKEN$UNRELATED" || exit 1; test "$CUSTOM" = "credential" || exit 2; printf '%s' "$1" > arg; cat; printf '\033[32m%s\033[0m' "$CUSTOM" >&2`
	literal := "$(exit 1) *"
	config := runner.Config{Executable: "/bin/sh", Args: []string{"-c", script, "fake", literal}, Env: map[string]string{"CUSTOM": "credential"}}
	var got string
	err := Run(t.Context(), config, dir, "task #42", func(s string) { got = s })
	if err != nil || got != "task #42[redacted]" {
		t.Fatalf("output %q, err %v", got, err)
	}
	arg, err := os.ReadFile(filepath.Join(dir, "arg"))
	if err != nil || string(arg) != literal {
		t.Fatalf("argument %q, err %v", arg, err)
	}
}

func TestProcessLog(t *testing.T) {
	var got string
	log := processLog{secrets: []string{"credential"}, output: func(s string) { got = s }}
	log.prepare()
	log.Write([]byte("start cred"))
	if got != "start " {
		t.Fatalf("partial output %q", got)
	}
	log.Write([]byte("ential\xff"))
	if got != "start [redacted]�" {
		t.Fatalf("output %q", got)
	}
	log.Write([]byte(strings.Repeat("界", maxLogBytes) + "done"))
	log.flush(true)
	if len(got) > maxLogBytes || !utf8.ValidString(got) || !strings.HasSuffix(got, "done") {
		t.Fatalf("invalid tail of size %d", len(got))
	}
}

func TestRunError(t *testing.T) {
	for _, tc := range []struct{ path, want string }{
		{"codex", "absolute"},
		{"/does/not/exist", "start runner"},
		{"/bin/sh", "exit status 9"},
	} {
		config := runner.Config{Executable: tc.path, Args: []string{"-c", "exit 9"}}
		if err := Run(t.Context(), config, t.TempDir(), "", func(string) {}); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("expected %q, got %v", tc.want, err)
		}
	}
}

func TestRunStopsProcessGroup(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	config := runner.Config{Executable: "/bin/sh", Args: []string{"-c", `sleep 30 & echo ready; wait`}}
	start := time.Now()
	err := Run(ctx, config, t.TempDir(), "", func(s string) {
		if strings.Contains(s, "ready") {
			cancel()
		}
	})
	if !errors.Is(err, context.Canceled) || time.Since(start) >= stopGrace {
		t.Fatalf("cancel returned %v after %v", err, time.Since(start))
	}
}
