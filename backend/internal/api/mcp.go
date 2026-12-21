package api

import (
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/review"
)

// mcpRequestTimeout is longer than the sidecar's default write timeout because
// start_review can fetch and materialize a worktree before responding.
const mcpRequestTimeout = 5 * time.Minute

// newMCPService registers every harness tool beside the existing API helpers.
// Tool handlers only read Triage state or write Triage artifacts; none calls a
// GitHub write route.
func (s *Server) newMCPService() *mcp.Service {
	service := mcp.NewService()
	service.Register(mcp.Tool{
		Name:        "list_prs",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: true},
		Description: "List pull requests with repo, number, title, author, head SHA, branch, base branch, draft state, reviewer request, viewer review and Triage review status (none, current, stale).",
		InputSchema: objectSchema(map[string]any{
			"tab":  stringEnumSchema([]string{"mine", "review", "all"}, "Which tab to list; defaults to review."),
			"repo": stringSchema("Optional tracked owner/name repository filter."),
		}),
		Handler: s.mcpListPRs,
	})
	service.Register(mcp.Tool{
		Name:        "get_pr",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: true},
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
	service.Register(mcp.Tool{
		Name:        "get_diff",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: true},
		Description: "Return the bounded real git diff with changed file metadata. Patches that do not fit are listed in the omitted metadata.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":   stringSchema("Tracked owner/name repository."),
				"number": integerSchema("Pull request number."),
			},
			"repo", "number",
		),
		Handler: s.mcpGetDiff,
	})
	service.Register(mcp.Tool{
		Name:        "start_review",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: true, OpenWorldHint: true},
		Description: "Ensure the PR worktree at the current head, write the untrusted brief sections under a Triage-owned brief directory, and return the versioned guide, effort and section manifest.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":   stringSchema("Tracked owner/name repository."),
				"number": integerSchema("Pull request number."),
				"effort": stringEnumSchema([]string{"low", "balanced", "high"}, "Review effort: low (single pass covering all five lenses, no subagents), balanced (default, up to two subagents covering all five lenses) or high (one subagent per lens)."),
			},
			"repo", "number",
		),
		Handler: s.mcpStartReview,
	})
	service.Register(mcp.Tool{
		Name:        "read_brief",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true},
		Description: "Read one bounded line slice of a brief section from the current head manifest, starting at a byte offset. Pass nextOffset from the previous result to continue, including inside a line cut by the byte cap.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":    stringSchema("Tracked owner/name repository."),
				"number":  integerSchema("Pull request number."),
				"section": stringEnumSchema([]string{"instructions", "guidelines", "context", "changed-files", "diff"}, "Section name from the start_review manifest."),
				"offset":  map[string]any{"type": "integer", "minimum": 0, "description": "0-based byte offset into the section; defaults to 0. Use nextOffset from the previous result to continue."},
				"limit":   map[string]any{"type": "integer", "minimum": 1, "maximum": 240, "description": "Maximum lines to return; defaults to 120, capped at 240."},
			},
			"repo", "number", "section",
		),
		Handler: s.mcpReadBrief,
	})
	service.Register(mcp.Tool{
		Name:        "save_review",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: true, OpenWorldHint: true},
		Description: "Validate findings against changed lines and save the review for the current head. Returns counts, drop reasons and kept finding summaries. Over-limit fields return invalid_input.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":       stringSchema("Tracked owner/name repository."),
				"number":     integerSchema("Pull request number."),
				"headSHA":    stringSchema("Head SHA returned by start_review."),
				"reviewedBy": stringSchema(fmt.Sprintf("Optional display signature, capped at %d characters.", review.MaxSignatureRunes)),
				"replace":    map[string]any{"type": "boolean", "description": "Overwrite an existing review at this head instead of returning review_exists."},
				"verdict": objectSchema(map[string]any{
					"safeToMerge": map[string]any{"type": "boolean"},
					"summary":     map[string]any{"type": "string"},
				}, "safeToMerge"),
				"findings": map[string]any{
					"type": "array",
					"items": objectSchema(map[string]any{
						"severity":       stringEnumSchema(review.SeverityValues(), "Severity."),
						"category":       stringEnumSchema(review.CategoryValues(), "Category."),
						"title":          stringSchema("Short finding title."),
						"claim":          stringSchema("What is wrong and why."),
						"suggestion":     stringSchema("Optional fix."),
						"file":           stringSchema("Changed file path."),
						"evidence":       stringSchema("One changed source line from the diff, without the leading + or - diff marker."),
						"guideline":      stringSchema("Optional guideline file."),
						"guidelineQuote": stringSchema("Exact rule quoted from the guidelines for conventions findings."),
					}, "severity", "category", "title", "claim", "file", "evidence"),
				},
			},
			"repo", "number", "headSHA", "verdict", "findings",
		),
		Handler: s.mcpSaveReview,
	})
	service.Register(mcp.Tool{
		Name:        "delete_finding",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: true},
		Description: "Remove one finding from the latest Triage review for the PR, keeping the remaining finding IDs stable. Returns removed, kept, safeToMerge and overridden.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":      stringSchema("Tracked owner/name repository."),
				"number":    integerSchema("Pull request number."),
				"findingID": stringSchema("Finding id such as F1."),
			},
			"repo", "number", "findingID",
		),
		Handler: s.mcpDeleteFinding,
	})
	service.Register(mcp.Tool{
		Name:        "clear_review",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: true},
		Description: "Delete every Triage review artifact for the PR and remove its worktree.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":   stringSchema("Tracked owner/name repository."),
				"number": integerSchema("Pull request number."),
			},
			"repo", "number",
		),
		Handler: s.mcpClearReview,
	})
	service.Register(mcp.Tool{
		Name:        "add_context",
		Annotations: &mcp.ToolAnnotations{},
		Description: "Append one context entry to the PR and return the stored entry with its C<n> id.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":   stringSchema("Tracked owner/name repository."),
				"number": integerSchema("Pull request number."),
				"source": stringSchema("Short source label such as linear, note or url."),
				"title":  stringSchema("Entry title."),
				"url":    stringSchema("Optional http or https link."),
				"body":   stringSchema("Markdown body, up to 8 KB."),
			},
			"repo", "number", "source", "title", "body",
		),
		Handler: s.mcpAddContext,
	})
	service.Register(mcp.Tool{
		Name:        "remove_context",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: true},
		Description: "Remove one context entry from the PR.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":    stringSchema("Tracked owner/name repository."),
				"number":  integerSchema("Pull request number."),
				"entryID": stringSchema("Context entry id such as C1."),
			},
			"repo", "number", "entryID",
		),
		Handler: s.mcpRemoveContext,
	})
	service.Register(mcp.Tool{
		Name:        "list_dependencies",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: true},
		Description: "List the direct upstream pull requests recorded as merge-order dependencies of one PR, with resolved state open, merged, closed or unknown.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":   stringSchema("Tracked owner/name repository."),
				"number": integerSchema("Downstream pull request number."),
			},
			"repo", "number",
		),
		Handler: s.mcpListDependencies,
	})
	service.Register(mcp.Tool{
		Name:        "add_dependency",
		Annotations: &mcp.ToolAnnotations{},
		Description: "Record that one PR depends on an upstream PR that must land first. Use only with explicit user intent; it does not merge either pull request.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":           stringSchema("Tracked downstream owner/name repository."),
				"number":         integerSchema("Downstream pull request number."),
				"upstreamRepo":   stringSchema("Tracked upstream owner/name repository."),
				"upstreamNumber": integerSchema("Upstream pull request number."),
				"rationale":      stringSchema("Optional short merge-order reason, up to 240 characters."),
				"source":         stringSchema("Optional origin label, up to 40 characters."),
			},
			"repo", "number", "upstreamRepo", "upstreamNumber",
		),
		Handler: s.mcpAddDependency,
	})
	service.Register(mcp.Tool{
		Name:        "remove_dependency",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: true},
		Description: "Remove one recorded direct upstream dependency from a PR.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":           stringSchema("Tracked downstream owner/name repository."),
				"number":         integerSchema("Downstream pull request number."),
				"upstreamRepo":   stringSchema("Upstream owner/name repository, even if no longer tracked."),
				"upstreamNumber": integerSchema("Upstream pull request number."),
			},
			"repo", "number", "upstreamRepo", "upstreamNumber",
		),
		Handler: s.mcpRemoveDependency,
	})
	service.Register(mcp.Tool{
		Name:        "write_explain",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: true, OpenWorldHint: true},
		Description: "Store an Explain answer for the current head and return artifact metadata.",
		InputSchema: objectSchema(
			map[string]any{
				"repo":       stringSchema("Tracked owner/name repository."),
				"number":     integerSchema("Pull request number."),
				"headSHA":    stringSchema("Head SHA the explanation describes."),
				"markdown":   stringSchema("Explanation markdown."),
				"reviewedBy": stringSchema(fmt.Sprintf("Optional display signature, capped at %d characters.", review.MaxSignatureRunes)),
			},
			"repo", "number", "headSHA", "markdown",
		),
		Handler: s.mcpWriteExplain,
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
	// The server's global write timeout is sized for webview routes; long
	// harness calls such as start_review get their own deadline.
	controller := http.NewResponseController(w)
	_ = controller.SetWriteDeadline(time.Now().Add(mcpRequestTimeout))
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
