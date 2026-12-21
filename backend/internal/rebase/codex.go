package rebase

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"syscall"
)

const maxLog = 16 << 10

// Run starts one Codex session with no terminal and no dependency on the
// initiating HTTP request. The user's local Codex login supplies model access.
func Run(dir, prompt string, session func(string), log io.Writer) error {
	cmd := exec.Command("codex", "exec", "--model", "gpt-6.2-sol", "--json",
		"--sandbox", "danger-full-access", "-c", `approval_policy="never"`, "-")
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	cmd.Stdin = strings.NewReader(prompt)
	cmd.Stderr = log
	cmd.Env = []string{}
	for _, key := range []string{"HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG", "SSH_AUTH_SOCK"} {
		if value, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+value)
		}
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("could not start Codex. Check that codex is installed and on PATH: %w", err)
	}
	events := bufio.NewReaderSize(stdout, maxLog)
	for {
		line, partial, err := events.ReadLine()
		if err != nil {
			break
		}
		if partial {
			// Drop oversized events while continuing to read subsequent ones.
			for partial && err == nil {
				_, partial, err = events.ReadLine()
			}
			continue
		}
		var event struct {
			Type     string `json:"type"`
			ThreadID string `json:"thread_id"`
			Message  string `json:"message"`
			Item     struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"item"`
		}
		if json.Unmarshal(line, &event) != nil {
			continue
		}
		switch {
		case event.Type == "thread.started":
			session(event.ThreadID)
		case event.Type == "item.completed" && event.Item.Type == "agent_message":
			fmt.Fprintln(log, event.Item.Text)
		case event.Type == "error":
			fmt.Fprintln(log, event.Message)
		}
	}
	return cmd.Wait()
}

// AppendLog keeps only a bounded tail of runner diagnostics.
func AppendLog(tail string, p []byte) string {
	tail += string(p)
	return tail[max(0, len(tail)-maxLog):]
}
