package mcp

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Endpoint is one sidecar handshake. The bridge asks for a fresh endpoint on
// every call so a restarted sidecar with a new port and token recovers without
// restarting the harness.
type Endpoint struct {
	Port  int
	Token string
}

// ServeStdio forwards newline-delimited JSON-RPC frames from in to the sidecar
// at endpoint(), writing responses to out. Only JSON-RPC frames reach out; all
// other output belongs on the process's stderr. Concurrent requests are
// dispatched in parallel and stdout writes are serialized.
func ServeStdio(ctx context.Context, in io.Reader, out io.Writer, endpoint func() (Endpoint, error)) error {
	var (
		writeMu sync.Mutex
		wg      sync.WaitGroup
	)
	client := &http.Client{Timeout: 6 * time.Minute}

	writeFrame := func(frame []byte) {
		writeMu.Lock()
		defer writeMu.Unlock()
		_, _ = out.Write(append(bytes.TrimSpace(frame), '\n'))
	}

	lines := make(chan []byte)
	errc := make(chan error, 1)
	go func() {
		scanner := bufio.NewScanner(in)
		scanner.Buffer(make([]byte, 64<<10), 4<<20)
		for scanner.Scan() {
			line := bytes.TrimSpace(scanner.Bytes())
			if len(line) == 0 {
				continue
			}
			frame := append([]byte(nil), line...)
			select {
			case lines <- frame:
			case <-ctx.Done():
				return
			}
		}
		errc <- scanner.Err()
	}()

	for {
		select {
		case <-ctx.Done():
			wg.Wait()
			return ctx.Err()
		case frame := <-lines:
			wg.Add(1)
			go func() {
				defer wg.Done()
				response, write := forwardFrame(ctx, client, endpoint, frame)
				if write && len(response) > 0 {
					writeFrame(response)
				}
			}()
		case err := <-errc:
			wg.Wait()
			return err
		}
	}
}

func forwardFrame(ctx context.Context, client *http.Client, endpoint func() (Endpoint, error), frame []byte) ([]byte, bool) {
	id, notification := requestID(frame)

	ep, err := endpoint()
	if err != nil {
		if notification {
			return nil, false
		}
		return unreachable(id, "runtime handshake unavailable: "+err.Error()), true
	}
	if ep.Port <= 0 || ep.Token == "" {
		if notification {
			return nil, false
		}
		return unreachable(id, "runtime handshake is invalid"), true
	}

	url := fmt.Sprintf("http://127.0.0.1:%d/mcp/rpc", ep.Port)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(frame))
	if err != nil {
		if notification {
			return nil, false
		}
		return unreachable(id, err.Error()), true
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+ep.Token)

	resp, err := client.Do(req)
	if err != nil {
		if notification {
			return nil, false
		}
		return unreachable(id, err.Error()), true
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		if notification {
			return nil, false
		}
		return unreachable(id, err.Error()), true
	}
	if resp.StatusCode == http.StatusNoContent || len(bytes.TrimSpace(body)) == 0 {
		return nil, false
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		if notification {
			return nil, false
		}
		message := strings.TrimSpace(string(body))
		var envelope struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(body, &envelope) == nil && envelope.Error.Message != "" {
			message = envelope.Error.Code + ": " + envelope.Error.Message
		}
		if message == "" {
			message = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		return unreachable(id, message), true
	}
	if notification {
		return nil, false
	}
	return bytes.TrimSpace(body), true
}

func requestID(frame []byte) (json.RawMessage, bool) {
	var parsed struct {
		ID json.RawMessage `json:"id"`
	}
	if json.Unmarshal(frame, &parsed) != nil {
		return nil, false
	}
	if len(parsed.ID) == 0 {
		return nil, true
	}
	return parsed.ID, false
}

func unreachable(id json.RawMessage, detail string) []byte {
	if len(id) == 0 {
		id = json.RawMessage("null")
	}
	message := "triage_unreachable: " + detail
	out, _ := json.Marshal(response{
		JSONRPC: "2.0",
		ID:      id,
		Error: &rpcError{
			Code:    -32000,
			Message: message,
			Data:    map[string]any{"code": "triage_unreachable", "message": message},
		},
	})
	return out
}
