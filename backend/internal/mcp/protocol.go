// Package mcp implements the small JSON-RPC subset Triage exposes to a
// harness over stdio. It knows nothing about GitHub, config or artifacts: the
// API registers tool handlers and owns all Triage data.
package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// ProtocolVersion is the MCP protocol version this server answers with.
const ProtocolVersion = "2025-06-18"

var supportedProtocolVersions = map[string]bool{
	"2025-06-18": true,
	"2025-03-26": true,
	"2024-11-05": true,
}

// Error is a classified tool failure. Code is stable and safe to branch on.
type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

func (e *Error) Error() string { return e.Message }

// Errorf builds a classified tool error.
func Errorf(code, format string, args ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

// ToolHandler runs one tool with the raw JSON arguments object.
type ToolHandler func(ctx context.Context, args json.RawMessage) (any, error)

// Tool is one MCP tool descriptor.
type Tool struct {
	Name        string
	Description string
	InputSchema map[string]any
	Annotations *ToolAnnotations
	Handler     ToolHandler
}

// ToolAnnotations describe the side effects and scope of a tool to a harness.
type ToolAnnotations struct {
	ReadOnlyHint    bool `json:"readOnlyHint"`
	DestructiveHint bool `json:"destructiveHint"`
	OpenWorldHint   bool `json:"openWorldHint"`
}

type toolDescriptor struct {
	Name        string           `json:"name"`
	Description string           `json:"description"`
	InputSchema map[string]any   `json:"inputSchema"`
	Annotations *ToolAnnotations `json:"annotations,omitempty"`
}

// Service holds registered tools and dispatches JSON-RPC frames.
type Service struct {
	order []string
	tools map[string]Tool
}

// NewService returns an empty tool registry.
func NewService() *Service {
	return &Service{tools: map[string]Tool{}}
}

// Register adds or replaces one tool.
func (s *Service) Register(tool Tool) {
	if tool.Name == "" || tool.Handler == nil {
		return
	}
	if _, exists := s.tools[tool.Name]; !exists {
		s.order = append(s.order, tool.Name)
	}
	s.tools[tool.Name] = tool
}

type request struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

type response struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

// Handle processes one newline-delimited JSON-RPC frame. It returns the
// response bytes and true when the request expects a response. Notifications
// return false.
func (s *Service) Handle(ctx context.Context, frame []byte) ([]byte, bool) {
	trimmed := strings.TrimSpace(string(frame))
	if trimmed == "" {
		return nil, false
	}

	var req request
	if err := json.Unmarshal([]byte(trimmed), &req); err != nil {
		out, _ := json.Marshal(response{
			JSONRPC: "2.0",
			ID:      json.RawMessage("null"),
			Error:   &rpcError{Code: -32700, Message: "parse error"},
		})
		return out, true
	}
	notification := len(req.ID) == 0
	if req.JSONRPC != "2.0" || req.Method == "" {
		if notification {
			return nil, false
		}
		return encodeResponse(req.ID, nil, &rpcError{Code: -32600, Message: "invalid request"})
	}
	if notification {
		return nil, false
	}

	switch req.Method {
	case "initialize":
		result := s.initialize(req.Params)
		return encodeResponse(req.ID, result, nil)
	case "ping":
		return encodeResponse(req.ID, map[string]any{}, nil)
	case "tools/list":
		tools := make([]toolDescriptor, 0, len(s.order))
		for _, name := range s.order {
			tool := s.tools[name]
			tools = append(tools, toolDescriptor{
				Name:        tool.Name,
				Description: tool.Description,
				InputSchema: tool.InputSchema,
				Annotations: tool.Annotations,
			})
		}
		return encodeResponse(req.ID, map[string]any{"tools": tools}, nil)
	case "tools/call":
		return s.callTool(ctx, req.ID, req.Params)
	default:
		return encodeResponse(req.ID, nil, &rpcError{Code: -32601, Message: "method not found"})
	}
}

func (s *Service) initialize(raw json.RawMessage) map[string]any {
	version := ProtocolVersion
	var params struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	if len(raw) > 0 && json.Unmarshal(raw, &params) == nil && supportedProtocolVersions[params.ProtocolVersion] {
		version = params.ProtocolVersion
	}
	return map[string]any{
		"protocolVersion": version,
		"capabilities": map[string]any{
			"tools": map[string]any{},
		},
		"serverInfo": map[string]any{
			"name":    "triage",
			"version": "0.1.0",
		},
	}
}

func (s *Service) callTool(ctx context.Context, id json.RawMessage, raw json.RawMessage) ([]byte, bool) {
	var params struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &params) != nil || params.Name == "" {
		return encodeResponse(id, nil, &rpcError{Code: -32602, Message: "invalid params"})
	}
	tool, ok := s.tools[params.Name]
	if !ok {
		return encodeResponse(id, nil, &rpcError{Code: -32602, Message: "unknown tool"})
	}
	args := params.Arguments
	if len(args) == 0 || strings.TrimSpace(string(args)) == "null" {
		args = json.RawMessage("{}")
	}

	var value any
	err := rejectUnknownArguments(args, tool.InputSchema, "arguments")
	if err == nil {
		value, err = tool.Handler(ctx, args)
	}
	if err != nil {
		var toolErr *Error
		if !errors.As(err, &toolErr) {
			toolErr = &Error{Code: "internal_error", Message: err.Error()}
		}
		text, _ := json.Marshal(map[string]any{"error": toolErr})
		return encodeToolResult(id, string(text), true)
	}
	text, err := json.Marshal(value)
	if err != nil {
		toolErr := &Error{Code: "internal_error", Message: "failed to encode tool result"}
		payload, _ := json.Marshal(map[string]any{"error": toolErr})
		return encodeToolResult(id, string(payload), true)
	}
	return encodeToolResult(id, string(text), false)
}

func encodeToolResult(id json.RawMessage, text string, isError bool) ([]byte, bool) {
	result := map[string]any{
		"content": []map[string]any{{"type": "text", "text": text}},
	}
	if isError {
		result["isError"] = true
	}
	return encodeResponse(id, result, nil)
}

func encodeResponse(id json.RawMessage, result any, rpcErr *rpcError) ([]byte, bool) {
	resp := response{JSONRPC: "2.0", ID: id, Error: rpcErr}
	if rpcErr == nil {
		if result == nil {
			result = map[string]any{}
		}
		data, err := json.Marshal(result)
		if err != nil {
			resp.Error = &rpcError{Code: -32603, Message: "failed to encode result"}
		} else {
			resp.Result = data
		}
	}
	out, _ := json.Marshal(resp)
	return out, true
}
