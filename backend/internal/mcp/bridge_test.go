package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestServeStdioForwardsAndHandlesConcurrentRequests(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/mcp/rpc" || r.Header.Get("Authorization") != "Bearer tok" {
			t.Errorf("request path=%s auth=%s", r.URL.Path, r.Header.Get("Authorization"))
		}
		calls.Add(1)
		var req struct {
			ID json.RawMessage `json:"id"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		time.Sleep(10 * time.Millisecond)
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":` + string(req.ID) + `,"result":{"ok":true}}`))
	}))
	defer server.Close()
	port := server.Listener.Addr().(*net.TCPAddr).Port

	frames := "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}\n"
	var out strings.Builder
	err := ServeStdio(context.Background(), strings.NewReader(frames), &out, func() (Endpoint, error) {
		return Endpoint{Port: port, Token: "tok"}, nil
	})
	if err != nil {
		t.Fatalf("ServeStdio: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("responses = %q, want 2 lines", out.String())
	}
	if calls.Load() != 2 {
		t.Fatalf("calls = %d, want 2", calls.Load())
	}
}

func TestServeStdioStopsOnContextCancel(t *testing.T) {
	pr, pw := io.Pipe()
	defer pw.Close()
	defer pr.Close()
	ctx, cancel := context.WithCancel(context.Background())

	done := make(chan error, 1)
	go func() {
		done <- ServeStdio(ctx, pr, io.Discard, func() (Endpoint, error) {
			return Endpoint{}, nil
		})
	}()
	cancel()

	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("ServeStdio = %v, want context.Canceled", err)
		}
	case <-time.After(time.Second):
		t.Fatal("ServeStdio did not stop after context cancellation")
	}
}

func TestServeStdioForwardsParseErrorsAndNullID(t *testing.T) {
	service := testService()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		out, respond := service.Handle(r.Context(), body)
		if !respond {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		_, _ = w.Write(out)
	}))
	defer server.Close()
	port := server.Listener.Addr().(*net.TCPAddr).Port
	endpoint := func() (Endpoint, error) {
		return Endpoint{Port: port, Token: "tok"}, nil
	}

	var out strings.Builder
	frames := "{\"jsonrpc\":\"2.0\",\"id\":null,\"method\":\"ping\"}\n"
	if err := ServeStdio(context.Background(), strings.NewReader(frames), &out, endpoint); err != nil {
		t.Fatalf("ServeStdio: %v", err)
	}
	if !strings.Contains(out.String(), `"id":null`) || !strings.Contains(out.String(), `"result":{}`) {
		t.Fatalf("null id response = %q", out.String())
	}

	out.Reset()
	if err := ServeStdio(context.Background(), strings.NewReader("{not json\n"), &out, endpoint); err != nil {
		t.Fatalf("ServeStdio: %v", err)
	}
	if !strings.Contains(out.String(), `-32700`) {
		t.Fatalf("parse error response = %q", out.String())
	}
}

func TestServeStdioReportsUnreachableAndRefreshesEndpoint(t *testing.T) {
	var fail atomic.Bool
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") != "Bearer fresh" && fail.Load() {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = io.WriteString(w, `{"error":{"code":"unauthorized","message":"missing or invalid bearer token"}}`)
			return
		}
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{}}`))
	}))
	defer server.Close()
	port := server.Listener.Addr().(*net.TCPAddr).Port

	var mu sync.Mutex
	in := strings.NewReader("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n")
	var out strings.Builder
	first := true
	endpoint := func() (Endpoint, error) {
		mu.Lock()
		defer mu.Unlock()
		if first {
			first = false
			return Endpoint{Port: 1, Token: "stale"}, nil
		}
		return Endpoint{Port: port, Token: "fresh"}, nil
	}
	if err := ServeStdio(context.Background(), in, &out, endpoint); err != nil {
		t.Fatalf("ServeStdio: %v", err)
	}
	if !strings.Contains(out.String(), "triage_unreachable") {
		t.Fatalf("missing sidecar response = %q, want triage_unreachable", out.String())
	}
}

func TestServeStdioTokenRefreshRecoversOnNextCall(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") != "Bearer fresh" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = io.WriteString(w, `{"error":{"code":"unauthorized","message":"missing or invalid bearer token"}}`)
			return
		}
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":2,"result":{}}`))
	}))
	defer server.Close()
	port := server.Listener.Addr().(*net.TCPAddr).Port
	token := "stale"
	endpoint := func() (Endpoint, error) {
		return Endpoint{Port: port, Token: token}, nil
	}
	// The second call sees the refreshed runtime file.
	frames := "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n"
	var out strings.Builder
	_ = ServeStdio(context.Background(), strings.NewReader(frames), &out, func() (Endpoint, error) {
		ep, err := endpoint()
		token = "fresh"
		return ep, err
	})
	if !strings.Contains(out.String(), "triage_unreachable") {
		t.Fatalf("first response = %q", out.String())
	}

	out.Reset()
	_ = ServeStdio(context.Background(), strings.NewReader(strings.ReplaceAll(frames, "id\":1", "id\":2")), &out, endpoint)
	if !strings.Contains(out.String(), `"result":{}`) {
		t.Fatalf("refreshed response = %q", out.String())
	}
	if calls.Load() != 2 {
		t.Fatalf("calls = %d, want 2", calls.Load())
	}
}
