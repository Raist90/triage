package rebasejob

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/Raist90/triage/backend/internal/runner"
)

const (
	maxLogBytes   = 64 << 10
	runnerTimeout = 30 * time.Minute
	stopGrace     = 5 * time.Second
)

// Run launches one approved command for the whole rebase. The callback receives
// replacement snapshots of the combined stdout/stderr tail.
func Run(ctx context.Context, config runner.Config, dir, prompt string, output func(string)) error {
	if err := config.Validate(); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, runnerTimeout)
	defer cancel()

	cmd := exec.Command(config.Executable, config.Args...)
	cmd.Dir = dir
	cmd.Stdin = strings.NewReader(prompt)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	// Bound Wait even if a descendant inherits an output pipe.
	cmd.WaitDelay = stopGrace
	cmd.Env = []string{}
	for _, name := range []string{"HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG", "SSH_AUTH_SOCK"} {
		if value, ok := os.LookupEnv(name); ok {
			cmd.Env = append(cmd.Env, name+"="+value)
		}
	}
	log := &processLog{output: output}
	for name, value := range config.Env {
		cmd.Env = append(cmd.Env, name+"="+value)
		if value != "" {
			log.secrets = append(log.secrets, value)
		}
	}
	log.prepare()
	// os/exec serializes writes when both streams share the same writer.
	cmd.Stdout, cmd.Stderr = log, log
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start runner: %w", err)
	}
	defer log.flush(true)
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			return fmt.Errorf("runner: %w", err)
		}
		return nil
	case <-ctx.Done():
		group := -cmd.Process.Pid
		_ = syscall.Kill(group, syscall.SIGTERM)
		timer := time.NewTimer(stopGrace)
		defer timer.Stop()
		select {
		case <-done:
			// A wrapper can exit before a child that ignored SIGTERM.
			if syscall.Kill(group, 0) == nil {
				<-timer.C
				_ = syscall.Kill(group, syscall.SIGKILL)
			}
		case <-timer.C:
			_ = syscall.Kill(group, syscall.SIGKILL)
			<-done
		}
		return ctx.Err()
	}
}

var controls = regexp.MustCompile(`\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])|[\x00-\x08\x0b-\x1f\x7f]`)

type processLog struct {
	output  func(string)
	secrets []string
	redact  *strings.Replacer
	pending string
	tail    string
}

func (l *processLog) Write(p []byte) (int, error) {
	l.pending += string(p)
	l.flush(false)
	return len(p), nil
}

func (l *processLog) flush(final bool) {
	// Never publish a partial configured value split across pipe reads.
	s := l.pending
	if len(s) == 0 {
		return
	}
	if l.redact != nil {
		s = l.redact.Replace(s)
	}
	end := len(s)
	if !final {
		for _, secret := range l.secrets {
			for n := min(len(secret)-1, len(s)); n > 0; n-- {
				if strings.HasSuffix(s, secret[:n]) {
					end = min(end, len(s)-n)
					break
				}
			}
		}
	}
	l.pending = s[end:]
	l.tail += s[:end]
	if len(l.tail) > maxLogBytes {
		l.tail = l.tail[len(l.tail)-maxLogBytes:]
	}
	text := controls.ReplaceAllString(strings.ToValidUTF8(l.tail, "�"), "")
	if len(text) > maxLogBytes {
		text = text[len(text)-maxLogBytes:]
		for !utf8.RuneStart(text[0]) {
			text = text[1:]
		}
	}
	l.output(text)
}

func (log *processLog) prepare() {
	if len(log.secrets) > 0 {
		// Replace overlapping values longest first, without rewriting the replacement.
		slices.SortFunc(log.secrets, func(a, b string) int { return len(b) - len(a) })
		var pairs []string
		for _, v := range log.secrets {
			pairs = append(pairs, v, "[redacted]")
		}
		log.redact = strings.NewReplacer(pairs...)
	}
}
