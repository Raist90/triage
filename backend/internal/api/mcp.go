package api

import (
	"io"
	"net/http"

	"github.com/Raist90/triage/backend/internal/mcp"
)

// newMCPService registers every harness tool beside the existing API helpers.
// Tool handlers only read Triage state or write Triage artifacts; none calls a
// GitHub write route.
func (s *Server) newMCPService() *mcp.Service {
	service := mcp.NewService()
	service.Register(mcp.Tool{
		Name:        "list_prs",
		Description: "List pull requests with repo, number, title, author, head SHA, branch, base branch, draft state, reviewer request, viewer review and Triage review status (none, current, stale).",
		InputSchema: objectSchema(map[string]any{
			"tab":     stringEnumSchema([]string{"mine", "review", "all"}, "Which tab to list; defaults to review."),
			"repo":    stringSchema("Optional tracked owner/name repository filter."),
			"refresh": boolSchema("Bypass the cached provider response."),
		}),
		Handler: s.mcpListPRs,
	})
	service.Register(mcp.Tool{
		Name:        "get_pr",
		Description: "Return one PR with metadata, resolved context, current or stale review summary and whether an explain artifact exists.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":   stringSchema("Tracked owner/name repository."),
				"number": integerSchema("Pull request number."),
			},
			"repo", "number",
		),
		Handler: s.mcpGetPR,
	})
	return service
}

func objectSchema(properties map[string]any, required ...string) map[string]any {
	schema := map[string]any{
		"type":                 "object",
		"properties":           properties,
		"additionalProperties": false,
	}
	if len(required) > 0 {
		schema["required"] = required
	}
	return schema
}

func stringSchema(description string) map[string]any {
	return map[string]any{"type": "string", "description": description}
}

func boolSchema(description string) map[string]any {
	return map[string]any{"type": "boolean", "description": description}
}

func integerSchema(description string) map[string]any {
	return map[string]any{"type": "integer", "minimum": 1, "description": description}
}

func stringEnumSchema(values []string, description string) map[string]any {
	return map[string]any{"type": "string", "enum": values, "description": description}
}

// handleMCPRPC serves POST /mcp/rpc as newline-free JSON-RPC. It bypasses Huma
// because harnesses, not the webview, call it and the OpenAPI document is not
// an MCP schema.
func (s *Server) handleMCPRPC(w http.ResponseWriter, r *http.Request) {
	if s.mcp == nil {
		writeError(w, http.StatusServiceUnavailable, codeInternal, "MCP is not configured")
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		writeError(w, http.StatusBadRequest, codeBadRequest, "failed to read MCP request")
		return
	}
	response, respond := s.mcp.Handle(r.Context(), body)
	if !respond || len(response) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(response)
}

// mcpToolError converts an internal envelope into a stable MCP tool error.
func mcpToolError(err error) error {
	if err == nil {
		return nil
	}
	if apiErr, ok := err.(*apiError); ok {
		return &mcp.Error{Code: apiErr.ErrorEnvelope.Error.Code, Message: apiErr.ErrorEnvelope.Error.Message}
	}
	return &mcp.Error{Code: "internal_error", Message: err.Error()}
}
