package mcp

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func testService() *Service {
	service := NewService()
	service.Register(Tool{
		Name:        "echo",
		Description: "Echo arguments back.",
		InputSchema: map[string]any{"type": "object"},
		Handler: func(_ context.Context, args json.RawMessage) (any, error) {
			var value map[string]any
			if err := json.Unmarshal(args, &value); err != nil {
				return nil, err
			}
			return value, nil
		},
	})
	service.Register(Tool{
		Name:        "fail",
		Description: "Return a classified error.",
		InputSchema: map[string]any{"type": "object"},
		Handler: func(context.Context, json.RawMessage) (any, error) {
			return nil, Errorf("repo_not_tracked", "repository is not tracked")
		},
	})
	return service
}

func decodeResponse(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode response: %v (%s)", err, raw)
	}
	return out
}

func TestInitializePingAndToolsList(t *testing.T) {
	service := testService()

	raw, respond := service.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}`))
	if !respond {
		t.Fatal("initialize did not respond")
	}
	resp := decodeResponse(t, raw)
	result := resp["result"].(map[string]any)
	if result["protocolVersion"] != "2025-03-26" {
		t.Fatalf("protocolVersion = %v", result["protocolVersion"])
	}
	if _, ok := result["capabilities"].(map[string]any)["tools"]; !ok {
		t.Fatalf("capabilities = %v", result["capabilities"])
	}

	raw, _ = service.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":"p","method":"ping"}`))
	resp = decodeResponse(t, raw)
	if resp["id"] != "p" || resp["result"] == nil {
		t.Fatalf("ping = %v", resp)
	}

	raw, _ = service.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`))
	resp = decodeResponse(t, raw)
	tools := resp["result"].(map[string]any)["tools"].([]any)
	if len(tools) != 2 {
		t.Fatalf("tools = %d, want 2", len(tools))
	}
	first := tools[0].(map[string]any)
	if first["name"] != "echo" || first["description"] == "" || first["inputSchema"] == nil {
		t.Fatalf("tool descriptor = %v", first)
	}
}

func TestNotificationIsIgnoredAndUnknownMethodFails(t *testing.T) {
	service := testService()
	if out, respond := service.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","method":"notifications/initialized"}`)); respond || len(out) != 0 {
		t.Fatalf("notification response = %s, respond = %v", out, respond)
	}
	raw, respond := service.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":3,"method":"nope"}`))
	if !respond {
		t.Fatal("unknown method did not respond")
	}
	resp := decodeResponse(t, raw)
	errObj := resp["error"].(map[string]any)
	if errObj["code"].(float64) != -32601 {
		t.Fatalf("error = %v", errObj)
	}
}

func TestToolCallSuccessAndClassifiedFailure(t *testing.T) {
	service := testService()
	raw, _ := service.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"echo","arguments":{"hello":"world"}}}`))
	resp := decodeResponse(t, raw)
	result := resp["result"].(map[string]any)
	if _, isError := result["isError"]; isError {
		t.Fatalf("unexpected isError: %v", result)
	}
	content := result["content"].([]any)[0].(map[string]any)
	if !strings.Contains(content["text"].(string), `"hello":"world"`) {
		t.Fatalf("text = %v", content["text"])
	}

	raw, _ = service.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"fail","arguments":{}}}`))
	resp = decodeResponse(t, raw)
	result = resp["result"].(map[string]any)
	if result["isError"] != true {
		t.Fatalf("result = %v, want isError", result)
	}
	text := result["content"].([]any)[0].(map[string]any)["text"].(string)
	if !strings.Contains(text, `"code":"repo_not_tracked"`) {
		t.Fatalf("error text = %s", text)
	}
}
