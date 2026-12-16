package api

import (
	"context"
	"encoding/json"
	"fmt"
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
	Tab     string `json:"tab"`
	Repo    string `json:"repo"`
	Refresh bool   `json:"refresh"`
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
	result, err := s.listPRs(ctx, tab, repoFilter, args.Refresh)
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
	if s.artifacts == nil || owner == "" || repo == "" {
		return "none"
	}
	if headSHA != "" {
		if _, ok := s.artifacts.Get(owner, repo, number, headSHA, "review"); ok {
			return "current"
		}
	}
	if _, ok := s.artifacts.Latest(owner, repo, number, "review"); ok {
		return "stale"
	}
	return "none"
}

type prArgs struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
}

type mcpReviewSummary struct {
	Status       string         `json:"status" enum:"current,stale"`
	SHA          string         `json:"sha"`
	CreatedAt    time.Time      `json:"createdAt"`
	Signature    string         `json:"signature,omitempty"`
	Origin       string         `json:"origin,omitempty"`
	Verdict      review.Verdict `json:"verdict"`
	FindingCount int            `json:"findingCount"`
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
	result := mcpGetPRResult{
		PR:      pr,
		Context: s.resolveContext(tracked.Owner, tracked.Name, args.Number, pr),
	}
	if s.artifacts != nil {
		if artifact, ok := s.artifacts.Get(tracked.Owner, tracked.Name, args.Number, pr.HeadSHA, "review"); ok && artifact.Review != nil {
			result.Review = reviewSummary("current", artifact)
		} else if artifact, ok := s.artifacts.Latest(tracked.Owner, tracked.Name, args.Number, "review"); ok && artifact.Review != nil {
			result.Review = reviewSummary("stale", artifact)
		}
		if _, ok := s.artifacts.Get(tracked.Owner, tracked.Name, args.Number, pr.HeadSHA, "explain"); ok {
			result.HasExplain = true
		} else if _, ok := s.artifacts.Latest(tracked.Owner, tracked.Name, args.Number, "explain"); ok {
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
		Status:       status,
		SHA:          artifact.SHA,
		CreatedAt:    artifact.CreatedAt,
		Signature:    artifact.Signature,
		Origin:       artifact.Origin,
		Verdict:      artifact.Review.Verdict,
		FindingCount: len(artifact.Review.Findings),
	}
}

type mcpDiffResult struct {
	Repo              string             `json:"repo"`
	Number            int                `json:"number"`
	HeadSHA           string             `json:"headSHA"`
	ChangedFiles      []review.BriefFile `json:"changedFiles"`
	SemanticAvailable bool               `json:"semanticAvailable"`
	SemanticDiff      review.BoundedText `json:"semanticDiff"`
	UncoveredDiff     review.BoundedText `json:"uncoveredDiff"`
	Notes             []string           `json:"notes,omitempty"`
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
	unified, err := s.loadDiff(ctx, tracked.Owner, tracked.Name, args.Number, pr.HeadSHA, false)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	files := diff.Parse(unified)
	report, available := diff.Semantic(ctx, unified)
	for index := range files {
		files[index].Kinds = diff.Kinds(files[index].Path)
		files[index].Semantic = report.Changes[files[index].Path]
	}
	semantic, covered := semanticReportMarkdown(files, report, available)
	changed, semanticText, uncovered, notes := review.BuildBoundedDiff(semantic, covered, files, unified, review.DefaultBudgets())
	return mcpDiffResult{
		Repo:              tracked.Owner + "/" + tracked.Name,
		Number:            args.Number,
		HeadSHA:           pr.HeadSHA,
		ChangedFiles:      changed,
		SemanticAvailable: available,
		SemanticDiff:      semanticText,
		UncoveredDiff:     uncovered,
		Notes:             notes,
	}, nil
}

// semanticReportMarkdown renders the structured sem changes as the same sort of
// file-headed report the worktree-backed review brief uses, so the bounded diff
// builder can split covered and uncovered files consistently.
func semanticReportMarkdown(files []diff.File, report diff.Report, available bool) (string, map[string]bool) {
	covered := map[string]bool{}
	if !available {
		return "", covered
	}
	var out strings.Builder
	for _, file := range files {
		changes := report.Changes[file.Path]
		if len(changes) == 0 {
			continue
		}
		covered[file.Path] = true
		fmt.Fprintf(&out, "### %s\n\n", file.Path)
		for _, change := range changes {
			label := strings.TrimSpace(change.EntityType + " " + change.EntityName)
			if label == "" {
				label = "change"
			}
			fmt.Fprintf(&out, "- %s: %s", change.ChangeType, label)
			if change.StartLine > 0 {
				if change.EndLine > change.StartLine {
					fmt.Fprintf(&out, " (lines %d-%d)", change.StartLine, change.EndLine)
				} else {
					fmt.Fprintf(&out, " (line %d)", change.StartLine)
				}
			}
			out.WriteByte('\n')
		}
		out.WriteByte('\n')
	}
	return out.String(), covered
}
