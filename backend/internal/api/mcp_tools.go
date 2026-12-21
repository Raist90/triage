package api

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/review"
)

type mcpPR struct {
	github.PR
	TriageReviewStatus string `json:"triageReviewStatus" enum:"none,current,stale"`
}

type mcpPRListResult struct {
	Viewer github.Viewer `json:"viewer"`
	PRs    []mcpPR       `json:"prs"`
}

type listPRsArgs struct {
	Tab  string `json:"tab"`
	Repo string `json:"repo"`
}

func (s *Server) mcpListPRs(ctx context.Context, raw json.RawMessage) (any, error) {
	var args listPRsArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid list_prs arguments")
	}
	tab := strings.TrimSpace(args.Tab)
	if tab == "" {
		tab = github.TabReview
	}
	if !github.ValidateTab(tab) {
		return nil, mcp.Errorf("invalid_input", "tab must be one of mine, review, all")
	}
	repoFilter := ""
	if strings.TrimSpace(args.Repo) != "" {
		tracked, err := s.trackedRepo(args.Repo)
		if err != nil {
			return nil, err
		}
		repoFilter = tracked.Owner + "/" + tracked.Name
	}
	if s.github == nil {
		return nil, mcp.Errorf("github_error", "GitHub is not configured")
	}
	result, err := s.listPRs(ctx, tab, repoFilter, false)
	if err != nil {
		if _, ok := err.(*apiError); !ok {
			err = s.providerError(err)
		}
		return nil, mcpToolError(err)
	}
	prs := make([]mcpPR, 0, len(result.PRs))
	for _, pr := range result.PRs {
		owner, repo := splitRepoName(pr.Repo)
		if owner == "" {
			owner, repo = splitRepoName(repoFilter)
		}
		if tracked, ok := s.findRepo(owner, repo); ok {
			owner, repo = tracked.Owner, tracked.Name
		}
		prs = append(prs, mcpPR{
			PR:                 pr,
			TriageReviewStatus: s.reviewStatus(owner, repo, pr.Number, pr.HeadSHA),
		})
	}
	return mcpPRListResult{Viewer: result.Viewer, PRs: prs}, nil
}

func splitRepoName(repo string) (string, string) {
	parts := strings.Split(strings.TrimSpace(repo), "/")
	if len(parts) != 2 {
		return "", ""
	}
	return parts[0], parts[1]
}

func (s *Server) reviewStatus(owner, repo string, number int, headSHA string) string {
	if s.artifacts == nil || owner == "" || repo == "" || headSHA == "" {
		return "none"
	}
	_, stale, found := s.artifacts.Resolve(owner, repo, number, headSHA, "review")
	if !found {
		return "none"
	}
	if stale {
		return "stale"
	}
	return "current"
}

type prArgs struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
}

type mcpReviewSummary struct {
	Status         string         `json:"status" enum:"current,stale"`
	SHA            string         `json:"sha"`
	CreatedAt      time.Time      `json:"createdAt"`
	Signature      string         `json:"signature,omitempty"`
	Origin         string         `json:"origin,omitempty"`
	Verdict        review.Verdict `json:"verdict"`
	FindingCount   int            `json:"findingCount"`
	DismissedCount int            `json:"dismissedCount"`
}

type mcpGetPRResult struct {
	PR         github.PR              `json:"pr"`
	Context    review.ResolvedContext `json:"context"`
	Review     *mcpReviewSummary      `json:"review,omitempty"`
	HasExplain bool                   `json:"hasExplain"`
}

func (s *Server) mcpGetPR(ctx context.Context, raw json.RawMessage) (any, error) {
	var args prArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid get_pr arguments")
	}
	tracked, err := s.trackedRepo(args.Repo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.Number); err != nil {
		return nil, err
	}
	if s.github == nil {
		return nil, mcp.Errorf("github_error", "GitHub is not configured")
	}
	pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, args.Number, false)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	if pr.HeadSHA == "" {
		return nil, mcp.Errorf("github_error", "GitHub did not report the head commit")
	}
	resolved, err := s.resolveContext(tracked.Owner, tracked.Name, args.Number, pr)
	if err != nil {
		return nil, mcp.Errorf("internal_error", "context store failed: %v", err)
	}
	result := mcpGetPRResult{
		PR:      pr,
		Context: resolved,
	}
	if s.artifacts != nil {
		if artifact, stale, found := s.artifacts.Resolve(tracked.Owner, tracked.Name, args.Number, pr.HeadSHA, "review"); found && artifact.Review != nil {
			status := "current"
			if stale {
				status = "stale"
			}
			result.Review = reviewSummary(status, artifact)
		}
		if _, _, found := s.artifacts.Resolve(tracked.Owner, tracked.Name, args.Number, pr.HeadSHA, "explain"); found {
			result.HasExplain = true
		}
	}
	return result, nil
}

func reviewSummary(status string, artifact *actions.Artifact) *mcpReviewSummary {
	if artifact == nil || artifact.Review == nil {
		return nil
	}
	return &mcpReviewSummary{
		Status:         status,
		SHA:            artifact.SHA,
		CreatedAt:      artifact.CreatedAt,
		Signature:      artifact.Signature,
		Origin:         artifact.Origin,
		Verdict:        review.EffectiveVerdict(*artifact.Review),
		FindingCount:   len(review.ActiveFindings(*artifact.Review)),
		DismissedCount: len(review.DismissedFindings(*artifact.Review)),
	}
}

type mcpDismissedFinding struct {
	ID       string          `json:"id"`
	File     string          `json:"file"`
	Line     int             `json:"line"`
	Severity review.Severity `json:"severity" enum:"blocking,warning,nitpick,praise"`
	Category review.Category `json:"category" enum:"security,correctness,design,architecture,conventions,tests"`
	Title    string          `json:"title"`
}

type mcpListFindingsResult struct {
	Repo      string                `json:"repo"`
	Number    int                   `json:"number"`
	HeadSHA   string                `json:"headSHA"`
	ReviewSHA string                `json:"reviewSHA"`
	Status    string                `json:"status" enum:"current,stale"`
	Verdict   review.Verdict        `json:"verdict"`
	Findings  []review.Finding      `json:"findings"`
	Dismissed []mcpDismissedFinding `json:"dismissed"`
}

// mcpListFindings serves the read-only list_findings tool. It resolves the
// current review for the head, or the latest stale one, and returns active
// findings beside the entries the user dismissed. No tool writes the flag.
func (s *Server) mcpListFindings(ctx context.Context, raw json.RawMessage) (any, error) {
	var args prArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid list_findings arguments")
	}
	tracked, err := s.trackedRepo(args.Repo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.Number); err != nil {
		return nil, err
	}
	if s.github == nil {
		return nil, mcp.Errorf("github_error", "GitHub is not configured")
	}
	if s.artifacts == nil {
		return nil, mcp.Errorf("internal_error", "artifact store is not configured")
	}
	pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, args.Number, false)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	if pr.HeadSHA == "" {
		return nil, mcp.Errorf("github_error", "GitHub did not report the head commit")
	}
	artifact, stale, found := s.artifacts.Resolve(tracked.Owner, tracked.Name, args.Number, pr.HeadSHA, "review")
	if !found || artifact == nil || artifact.Review == nil {
		return nil, mcp.Errorf("not_found", "no review artifact for this pull request")
	}
	status := "current"
	if stale {
		status = "stale"
	}
	dismissed := make([]mcpDismissedFinding, 0, len(artifact.Review.Findings))
	for _, finding := range review.DismissedFindings(*artifact.Review) {
		dismissed = append(dismissed, mcpDismissedFinding{
			ID:       finding.ID,
			File:     finding.File,
			Line:     finding.Line,
			Severity: finding.Severity,
			Category: finding.Category,
			Title:    finding.Title,
		})
	}
	active := review.ActiveFindings(*artifact.Review)
	if active == nil {
		active = []review.Finding{}
	}
	return mcpListFindingsResult{
		Repo:      tracked.Owner + "/" + tracked.Name,
		Number:    args.Number,
		HeadSHA:   pr.HeadSHA,
		ReviewSHA: artifact.SHA,
		Status:    status,
		Verdict:   review.EffectiveVerdict(*artifact.Review),
		Findings:  active,
		Dismissed: dismissed,
	}, nil
}

type mcpDiffResult struct {
	Repo         string             `json:"repo"`
	Number       int                `json:"number"`
	HeadSHA      string             `json:"headSHA"`
	ChangedFiles []review.BriefFile `json:"changedFiles"`
	Diff         review.BoundedText `json:"diff"`
	Notes        []string           `json:"notes,omitempty"`
}

func (s *Server) mcpGetDiff(ctx context.Context, raw json.RawMessage) (any, error) {
	var args prArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid get_diff arguments")
	}
	tracked, err := s.trackedRepo(args.Repo)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(args.Number); err != nil {
		return nil, err
	}
	if s.github == nil {
		return nil, mcp.Errorf("github_error", "GitHub is not configured")
	}
	pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, args.Number, false)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	if pr.HeadSHA == "" {
		return nil, mcp.Errorf("github_error", "GitHub did not report the head commit")
	}
	unified, err := s.loadDiff(ctx, tracked.Owner, tracked.Name, args.Number, pr, false)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	files := diff.Parse(unified)
	changed, diffText, notes := review.BuildBoundedDiff(files, unified, review.DefaultBudgets())
	return mcpDiffResult{
		Repo:         tracked.Owner + "/" + tracked.Name,
		Number:       args.Number,
		HeadSHA:      pr.HeadSHA,
		ChangedFiles: changed,
		Diff:         diffText,
		Notes:        notes,
	}, nil
}
