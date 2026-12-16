package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/review"
	"github.com/Raist90/triage/backend/internal/worktree"
)

type startReviewArgs struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
	Effort string `json:"effort"`
}

func (s *Server) mcpStartReview(ctx context.Context, raw json.RawMessage) (any, error) {
	var args startReviewArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid start_review arguments")
	}
	effort, ok := review.ParseEffort(args.Effort)
	if !ok {
		return nil, mcp.Errorf("invalid_input", "effort must be one of low, balanced, high")
	}
	tracked, number, err := s.reviewTarget(args.Repo, args.Number)
	if err != nil {
		return nil, err
	}
	if s.github == nil {
		return nil, mcp.Errorf("github_error", "GitHub is not configured")
	}
	pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, number, true)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	if pr.HeadSHA == "" {
		return nil, mcp.Errorf("github_error", "GitHub did not report the head commit")
	}
	if s.worktrees == nil {
		return nil, mcp.Errorf("worktree_failed", "The worktree manager is not configured")
	}
	info, err := s.worktrees.Ensure(ctx, tracked, number, pr.HeadSHA, pr.BaseBranch)
	if err != nil {
		return nil, worktreeToolError(err)
	}
	unified, err := s.loadDiff(ctx, tracked.Owner, tracked.Name, number, pr.HeadSHA, true)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	semantic, covered, _ := review.Semantic(ctx, info.Dir, info.BaseSHA, pr.HeadSHA)
	guidelines := review.Guidelines(ctx, info.Dir)
	files := parseGroundedFiles(ctx, unified)
	budgets := review.BudgetsFor(effort)
	changed, semanticText, uncovered, notes := review.BuildBoundedDiff(semantic, covered, files, unified, budgets)
	return review.ReviewBrief{
		GuideVersion: review.ReviewGuideVersion,
		Effort:       effort,
		Instructions: review.InstructionsFor(effort),
		PR: review.BriefPR{
			Repo:        tracked.Owner + "/" + tracked.Name,
			Number:      number,
			Title:       pr.Title,
			Author:      pr.Author,
			URL:         pr.URL,
			Branch:      pr.Branch,
			BaseBranch:  pr.BaseBranch,
			Description: pr.Description,
		},
		HeadSHA:       pr.HeadSHA,
		BaseSHA:       info.BaseSHA,
		Worktree:      info.Dir,
		Context:       s.resolveContext(tracked.Owner, tracked.Name, number, pr),
		Guidelines:    review.BoundedGuidelines(guidelines, budgets),
		ChangedFiles:  changed,
		SemanticDiff:  semanticText,
		UncoveredDiff: uncovered,
		Notes:         notes,
	}, nil
}

type submittedFinding struct {
	Severity       review.Severity `json:"severity"`
	Category       review.Category `json:"category"`
	Title          string          `json:"title"`
	Claim          string          `json:"claim"`
	Suggestion     string          `json:"suggestion"`
	File           string          `json:"file"`
	Evidence       string          `json:"evidence"`
	Entity         string          `json:"entity"`
	Guideline      string          `json:"guideline"`
	GuidelineQuote string          `json:"guidelineQuote"`
}

type saveReviewArgs struct {
	Repo       string             `json:"repo"`
	Number     int                `json:"number"`
	HeadSHA    string             `json:"headSHA"`
	ReviewedBy string             `json:"reviewedBy"`
	Verdict    *review.Verdict    `json:"verdict"`
	Findings   []submittedFinding `json:"findings"`
}

type saveReviewResult struct {
	Review     review.Review `json:"review"`
	Kept       int           `json:"kept"`
	Dropped    int           `json:"dropped"`
	Unverified int           `json:"unverified"`
}

func (s *Server) mcpSaveReview(ctx context.Context, raw json.RawMessage) (any, error) {
	var args saveReviewArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid save_review arguments")
	}
	tracked, number, err := s.reviewTarget(args.Repo, args.Number)
	if err != nil {
		return nil, err
	}
	headSHA := strings.TrimSpace(args.HeadSHA)
	if headSHA == "" {
		return nil, mcp.Errorf("invalid_input", "headSHA is required")
	}
	if args.Verdict == nil {
		return nil, mcp.Errorf("invalid_input", "verdict is required")
	}
	if s.github == nil {
		return nil, mcp.Errorf("github_error", "GitHub is not configured")
	}
	pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, number, true)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	if pr.HeadSHA == "" || !strings.EqualFold(pr.HeadSHA, headSHA) {
		return nil, headMovedError(pr.HeadSHA)
	}
	if s.artifacts == nil {
		return nil, mcp.Errorf("internal_error", "artifact store is not configured")
	}
	if s.worktrees == nil {
		return nil, mcp.Errorf("worktree_failed", "The worktree manager is not configured")
	}
	info, err := s.worktrees.Ensure(ctx, tracked, number, pr.HeadSHA, pr.BaseBranch)
	if err != nil {
		return nil, worktreeToolError(err)
	}
	unified, err := s.loadDiff(ctx, tracked.Owner, tracked.Name, number, pr.HeadSHA, false)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	files := parseGroundedFiles(ctx, unified)
	guidelines := review.Guidelines(ctx, info.Dir)
	grounding := review.Grounding{Files: files, Guidelines: guidelines}

	findings := make([]review.Finding, 0, len(args.Findings))
	for _, item := range args.Findings {
		findings = append(findings, review.Finding{
			Severity:       item.Severity,
			Category:       item.Category,
			Title:          item.Title,
			Claim:          item.Claim,
			Suggestion:     item.Suggestion,
			File:           item.File,
			Evidence:       item.Evidence,
			Entity:         item.Entity,
			Guideline:      item.Guideline,
			GuidelineQuote: item.GuidelineQuote,
		})
	}
	sanitized := review.Sanitize(review.Review{Verdict: *args.Verdict, Findings: findings}, grounding)
	artifact := actions.Artifact{
		ActionID:  "review",
		SHA:       pr.HeadSHA,
		CreatedAt: time.Now().UTC(),
		Review:    &sanitized,
		Origin:    "mcp",
		Signature: cleanSignature(args.ReviewedBy),
	}
	if err := s.artifacts.Put(tracked.Owner, tracked.Name, number, artifact); err != nil {
		return nil, mcp.Errorf("internal_error", "failed to store review: %v", err)
	}
	if err := s.worktrees.Remove(ctx, tracked, number); err != nil {
		s.logger.Warn("worktree cleanup failed", "repo", tracked.Owner+"/"+tracked.Name, "number", number, "err", err)
	}
	return saveReviewResult{
		Review:     sanitized,
		Kept:       len(sanitized.Findings),
		Dropped:    len(sanitized.Dropped),
		Unverified: sanitized.Unverified,
	}, nil
}

type deleteFindingArgs struct {
	Repo      string `json:"repo"`
	Number    int    `json:"number"`
	FindingID string `json:"findingID"`
}

type deleteFindingResult struct {
	Review  review.Review `json:"review"`
	Removed string        `json:"removed"`
	Kept    int           `json:"kept"`
}

func (s *Server) mcpDeleteFinding(_ context.Context, raw json.RawMessage) (any, error) {
	var args deleteFindingArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid delete_finding arguments")
	}
	tracked, number, err := s.reviewTarget(args.Repo, args.Number)
	if err != nil {
		return nil, err
	}
	findingID := strings.TrimSpace(args.FindingID)
	if findingID == "" {
		return nil, mcp.Errorf("invalid_input", "findingID is required")
	}
	if s.artifacts == nil {
		return nil, mcp.Errorf("internal_error", "artifact store is not configured")
	}
	latest, ok := s.artifacts.Latest(tracked.Owner, tracked.Name, number, "review")
	if !ok {
		return nil, mcp.Errorf("not_found", "no review artifact for this pull request")
	}
	updated, err := s.artifacts.Update(tracked.Owner, tracked.Name, number, latest.SHA, "review", func(artifact *actions.Artifact) error {
		if artifact.Review == nil {
			return mcp.Errorf("not_found", "review artifact has no findings")
		}
		index := -1
		for i, finding := range artifact.Review.Findings {
			if finding.ID == findingID {
				index = i
				break
			}
		}
		if index < 0 {
			return mcp.Errorf("finding_not_found", "finding %s does not exist", findingID)
		}
		findings := artifact.Review.Findings
		artifact.Review.Findings = append(findings[:index], findings[index+1:]...)
		if artifact.Review.Findings == nil {
			artifact.Review.Findings = []review.Finding{}
		}
		review.ApplyVerdictRule(artifact.Review)
		return nil
	})
	if err != nil {
		if errors.Is(err, actions.ErrNotFound) {
			return nil, mcp.Errorf("not_found", "no review artifact for this pull request")
		}
		var toolErr *mcp.Error
		if errors.As(err, &toolErr) {
			return nil, toolErr
		}
		return nil, mcp.Errorf("internal_error", "failed to update review: %v", err)
	}
	if updated.Review == nil {
		return nil, mcp.Errorf("not_found", "review artifact has no findings")
	}
	return deleteFindingResult{
		Review:  *updated.Review,
		Removed: findingID,
		Kept:    len(updated.Review.Findings),
	}, nil
}

type clearReviewArgs struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
}

func (s *Server) mcpClearReview(ctx context.Context, raw json.RawMessage) (any, error) {
	var args clearReviewArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid clear_review arguments")
	}
	tracked, number, err := s.reviewTarget(args.Repo, args.Number)
	if err != nil {
		return nil, err
	}
	if s.artifacts == nil {
		return nil, mcp.Errorf("internal_error", "artifact store is not configured")
	}
	cleared, err := s.artifacts.DeleteAction(tracked.Owner, tracked.Name, number, "review")
	if err != nil {
		return nil, mcp.Errorf("internal_error", "failed to clear reviews: %v", err)
	}
	if s.worktrees != nil {
		if err := s.worktrees.Remove(ctx, tracked, number); err != nil {
			return nil, worktreeToolError(err)
		}
	}
	return map[string]any{"cleared": cleared}, nil
}

type writeExplainArgs struct {
	Repo       string `json:"repo"`
	Number     int    `json:"number"`
	HeadSHA    string `json:"headSHA"`
	Markdown   string `json:"markdown"`
	ReviewedBy string `json:"reviewedBy"`
}

type writeExplainResult struct {
	Artifact actions.Artifact `json:"artifact"`
}

func (s *Server) mcpWriteExplain(ctx context.Context, raw json.RawMessage) (any, error) {
	var args writeExplainArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid write_explain arguments")
	}
	tracked, number, err := s.reviewTarget(args.Repo, args.Number)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(args.Markdown) == "" {
		return nil, mcp.Errorf("invalid_input", "markdown is required")
	}
	headSHA := strings.TrimSpace(args.HeadSHA)
	if headSHA == "" {
		return nil, mcp.Errorf("invalid_input", "headSHA is required")
	}
	if s.github == nil {
		return nil, mcp.Errorf("github_error", "GitHub is not configured")
	}
	if s.artifacts == nil {
		return nil, mcp.Errorf("internal_error", "artifact store is not configured")
	}
	pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, number, true)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	if pr.HeadSHA == "" || !strings.EqualFold(pr.HeadSHA, headSHA) {
		return nil, headMovedError(pr.HeadSHA)
	}
	artifact := actions.Artifact{
		ActionID:  "explain",
		SHA:       pr.HeadSHA,
		CreatedAt: time.Now().UTC(),
		Markdown:  args.Markdown,
		Origin:    "mcp",
		Signature: cleanSignature(args.ReviewedBy),
	}
	if err := s.artifacts.Put(tracked.Owner, tracked.Name, number, artifact); err != nil {
		return nil, mcp.Errorf("internal_error", "failed to store explanation: %v", err)
	}
	return writeExplainResult{Artifact: artifact}, nil
}

func (s *Server) reviewTarget(rawRepo string, number int) (config.Repo, int, error) {
	tracked, err := s.trackedRepo(rawRepo)
	if err != nil {
		return config.Repo{}, 0, err
	}
	if err := s.requireNumber(number); err != nil {
		return config.Repo{}, 0, err
	}
	return tracked, number, nil
}

func parseGroundedFiles(ctx context.Context, unified []byte) []diff.File {
	files := diff.Parse(unified)
	report, _ := diff.Semantic(ctx, unified)
	for index := range files {
		files[index].Kinds = diff.Kinds(files[index].Path)
		files[index].Semantic = report.Changes[files[index].Path]
	}
	return files
}

func worktreeToolError(err error) error {
	var typed *worktree.Error
	if errors.As(err, &typed) {
		return &mcp.Error{Code: typed.Code, Message: typed.Message}
	}
	return mcp.Errorf("worktree_failed", "Worktree operation failed: %v", err)
}

func headMovedError(newSHA string) error {
	message := "The pull request moved while the review was in progress; report the review as stale."
	if newSHA != "" {
		message = fmt.Sprintf("The pull request head moved to %s; report the review as stale.", newSHA)
	}
	return &mcp.Error{
		Code:    "head_moved",
		Message: message,
		Data:    map[string]any{"headSHA": newSHA},
	}
}

func cleanSignature(raw string) string {
	value := strings.TrimSpace(raw)
	runes := []rune(value)
	if len(runes) > 80 {
		value = string(runes[:80])
	}
	return value
}
