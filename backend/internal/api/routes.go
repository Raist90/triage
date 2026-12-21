package api

import (
	"net/http"

	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/danielgtaylor/huma/v2"
)

// RepoPath is the owner/repo pair shared by every per-repository route. The
// pattern matches what GitHub allows in a repo name.
type RepoPath struct {
	Owner string `path:"owner" pattern:"^[A-Za-z0-9_.-]+$" doc:"Repository owner"`
	Repo  string `path:"repo" pattern:"^[A-Za-z0-9_.-]+$" doc:"Repository name"`
}

// PRPath adds the pull request number.
type PRPath struct {
	RepoPath
	Number int `path:"number" minimum:"1" doc:"Pull request number"`
}

// Output wrappers. Huma documents the Body field as the success response.
type (
	okOutput         struct{ Body okResponse }
	clearedOutput    struct{ Body clearedResponse }
	configOutput     struct{ Body configResponse }
	prListOutput     struct{ Body prListResponse }
	prDetailOutput   struct{ Body prDetailResponse }
	diffOutput       struct{ Body diff.Response }
	commentsOutput   struct{ Body commentsResponse }
	artifactOutput   struct{ Body artifactResponse }
	dependencyOutput struct{ Body dependencyListResponse }
)

// registerRoutes declares every operation. Inputs, query and body tags are the
// contract; the committed openapi.json is generated from this list.
func (s *Server) registerRoutes(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "health",
		Method:      http.MethodGet,
		Path:        "/health",
		Summary:     "Liveness probe",
		Description: "The only route that does not require the bearer token.",
		Tags:        []string{"system"},
	}, s.getHealth)

	huma.Register(api, huma.Operation{
		OperationID: "get-config",
		Method:      http.MethodGet,
		Path:        "/config",
		Summary:     "Webview-safe configuration",
		Tags:        []string{"system"},
	}, s.getConfig)

	huma.Register(api, huma.Operation{
		OperationID: "invalidate-cache",
		Method:      http.MethodPost,
		Path:        "/cache/invalidate",
		Summary:     "Clear every cached provider response",
		Tags:        []string{"system"},
	}, s.invalidateCacheHandler)

	huma.Register(api, huma.Operation{
		OperationID: "clear-artifacts",
		Method:      http.MethodPost,
		Path:        "/artifacts/clear",
		Summary:     "Delete stored Explain and Review artifacts",
		Tags:        []string{"system"},
	}, s.clearArtifactsHandler)

	huma.Register(api, huma.Operation{
		OperationID: "clear-worktrees",
		Method:      http.MethodPost,
		Path:        "/worktrees/clear",
		Summary:     "Delete review worktrees and prune registrations",
		Tags:        []string{"system"},
	}, s.clearWorktreesHandler)

	huma.Register(api, huma.Operation{
		OperationID: "list-prs",
		Method:      http.MethodGet,
		Path:        "/prs",
		Summary:     "List pull requests for one tab",
		Tags:        []string{"prs"},
	}, s.getPRs)

	huma.Register(api, huma.Operation{
		OperationID: "get-pr",
		Method:      http.MethodGet,
		Path:        "/pr/{owner}/{repo}/{number}",
		Summary:     "One pull request with metadata and conversation",
		Tags:        []string{"prs"},
	}, s.getPR)

	huma.Register(api, huma.Operation{
		OperationID: "save-checkpoint",
		Method:      http.MethodPost,
		Path:        "/pr/{owner}/{repo}/{number}/checkpoint",
		Summary:     "Mark the visible PR revision reviewed locally",
		Tags:        []string{"prs"},
	}, s.saveCheckpoint)

	huma.Register(api, huma.Operation{
		OperationID: "delete-checkpoint",
		Method:      http.MethodDelete,
		Path:        "/pr/{owner}/{repo}/{number}/checkpoint",
		Summary:     "Undo the review checkpoint for the visible PR revision",
		Tags:        []string{"prs"},
	}, s.deleteCheckpoint)

	huma.Register(api, huma.Operation{
		OperationID: "get-review-delta",
		Method:      http.MethodGet,
		Path:        "/pr/{owner}/{repo}/{number}/checkpoint/diff",
		Summary:     "Compare the reviewed checkpoint with the current PR head",
		Tags:        []string{"prs"},
	}, s.getReviewDelta)

	huma.Register(api, huma.Operation{
		OperationID: "get-pr-diff",
		Method:      http.MethodGet,
		Path:        "/pr/{owner}/{repo}/{number}/diff",
		Summary:     "Per-file unified diff with semantic annotations",
		Tags:        []string{"prs"},
	}, s.getPRDiff)

	huma.Register(api, huma.Operation{
		OperationID:  "submit-review",
		Method:       http.MethodPost,
		Path:         "/pr/{owner}/{repo}/{number}/review",
		Summary:      "Approve, request changes or comment on a pull request",
		Description:  "Submits the viewer's pending review when one exists, otherwise creates a review with the body.",
		MaxBodyBytes: maxReviewBody,
		Tags:         []string{"prs"},
	}, s.submitReview)

	huma.Register(api, huma.Operation{
		OperationID:  "publish-review-draft",
		Method:       http.MethodPost,
		Path:         "/pr/{owner}/{repo}/{number}/review/draft",
		Summary:      "Publish review findings as one pending review on GitHub",
		Description:  "Creates a draft review with one inline comment per finding. Nothing is public until the review is submitted. With replace, an existing Triage-authored draft is discarded and recreated.",
		MaxBodyBytes: maxPRStateBody,
		Tags:         []string{"prs"},
	}, s.publishReviewDraft)

	huma.Register(api, huma.Operation{
		OperationID: "discard-review-draft",
		Method:      http.MethodDelete,
		Path:        "/pr/{owner}/{repo}/{number}/review/draft",
		Summary:     "Discard the viewer's pending review on GitHub",
		Tags:        []string{"prs"},
	}, s.discardReviewDraft)

	huma.Register(api, huma.Operation{
		OperationID:  "set-pr-draft",
		Method:       http.MethodPost,
		Path:         "/pr/{owner}/{repo}/{number}/draft",
		Summary:      "Toggle draft state on your own pull request",
		MaxBodyBytes: maxPRStateBody,
		Tags:         []string{"prs"},
	}, s.setPRDraft)

	huma.Register(api, huma.Operation{
		OperationID:  "merge-pr",
		Method:       http.MethodPost,
		Path:         "/pr/{owner}/{repo}/{number}/merge",
		Summary:      "Squash merge your own pull request",
		MaxBodyBytes: maxPRStateBody,
		Tags:         []string{"prs"},
	}, s.mergePR)

	huma.Register(api, huma.Operation{
		OperationID: "close-pr",
		Method:      http.MethodPost,
		Path:        "/pr/{owner}/{repo}/{number}/close",
		Summary:     "Close your own pull request without merging",
		Tags:        []string{"prs"},
	}, s.closePR)

	huma.Register(api, huma.Operation{
		OperationID: "list-comments",
		Method:      http.MethodGet,
		Path:        "/pr/{owner}/{repo}/{number}/comments",
		Summary:     "Inline review comments anchored in the diff",
		Tags:        []string{"comments"},
	}, s.listComments)

	huma.Register(api, huma.Operation{
		OperationID:  "create-comment",
		Method:       http.MethodPost,
		Path:         "/pr/{owner}/{repo}/{number}/comments",
		Summary:      "Post one inline review comment",
		MaxBodyBytes: maxReviewBody,
		Tags:         []string{"comments"},
	}, s.createComment)

	huma.Register(api, huma.Operation{
		OperationID: "delete-comment",
		Method:      http.MethodDelete,
		Path:        "/pr/{owner}/{repo}/{number}/comments/{commentID}",
		Summary:     "Delete your own inline review comment",
		Tags:        []string{"comments"},
	}, s.deleteComment)

	huma.Register(api, huma.Operation{
		OperationID: "list-pr-dependencies",
		Method:      http.MethodGet,
		Path:        "/pr/{owner}/{repo}/{number}/dependencies",
		Summary:     "Direct upstream dependencies for one pull request",
		Tags:        []string{"prs"},
	}, s.getPRDependencies)

	huma.Register(api, huma.Operation{
		OperationID:  "add-pr-dependency",
		Method:       http.MethodPost,
		Path:         "/pr/{owner}/{repo}/{number}/dependencies",
		Summary:      "Record one direct upstream dependency",
		MaxBodyBytes: maxPRStateBody,
		Tags:         []string{"prs"},
	}, s.addPRDependency)

	huma.Register(api, huma.Operation{
		OperationID: "remove-pr-dependency",
		Method:      http.MethodDelete,
		Path:        "/pr/{owner}/{repo}/{number}/dependencies/{targetOwner}/{targetRepo}/{targetNumber}",
		Summary:     "Remove one direct upstream dependency",
		Tags:        []string{"prs"},
	}, s.deletePRDependency)

	huma.Register(api, huma.Operation{
		OperationID: "get-artifact",
		Method:      http.MethodGet,
		Path:        "/pr/{owner}/{repo}/{number}/artifacts/{kind}",
		Summary:     "Current or latest stale artifact, with review history",
		Tags:        []string{"actions"},
	}, s.getArtifact)
}
