package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/briefstore"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/contextstore"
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
	if s.worktrees == nil {
		return nil, mcp.Errorf("worktree_failed", "The worktree manager is not configured")
	}
	if s.briefs == nil {
		return nil, mcp.Errorf("internal_error", "The brief store is not configured")
	}
	pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, number, true)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	if pr.HeadSHA == "" {
		return nil, mcp.Errorf("github_error", "GitHub did not report the head commit")
	}
	info, err := s.worktrees.Ensure(ctx, tracked, number, pr.HeadSHA, pr.BaseBranch)
	if err != nil {
		return nil, worktreeToolError(err)
	}
	unified, err := s.loadDiff(ctx, tracked.Owner, tracked.Name, number, pr.HeadSHA, true)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	guidelineDocs, err := review.GuidelineDocs(ctx, info.Dir)
	if err != nil {
		s.logger.Warn("guideline read failed", "repo", tracked.Owner+"/"+tracked.Name, "number", number, "err", err)
	}
	files := diff.Parse(unified)
	budgets := review.BudgetsFor(effort)
	changed, diffText, notes := review.BuildBoundedDiff(files, unified, budgets)
	instructions := review.InstructionsFor(effort)
	guidelinesText := review.BoundedGuidelines(review.RenderGuidelines(guidelineDocs), budgets)

	resolved := s.resolveContext(tracked.Owner, tracked.Name, number, pr)
	contextMarkdown := renderBriefContext(resolved, pr.Description)
	changedJSON, err := json.MarshalIndent(changed, "", "  ")
	if err != nil {
		return nil, mcp.Errorf("internal_error", "failed to encode changed files: %v", err)
	}
	changedJSON = append(changedJSON, '\n')

	dir, stored, err := s.briefs.Write(tracked.Owner, tracked.Name, number, pr.HeadSHA, []briefstore.File{
		{Name: "instructions", Filename: "instructions.md", Body: instructions},
		{Name: "guidelines", Filename: "guidelines.md", Body: guidelinesText.Text, Truncated: guidelinesText.Truncated, Omitted: guidelinesText.Omitted},
		{Name: "context", Filename: "context.md", Body: contextMarkdown},
		{Name: "changed-files", Filename: "changed-files.json", Body: string(changedJSON)},
		{Name: "diff", Filename: "diff.patch", Body: diffText.Text, Truncated: diffText.Truncated, Omitted: diffText.Omitted},
	})
	if err != nil {
		return nil, mcp.Errorf("internal_error", "failed to write review brief: %v", err)
	}
	sections := make([]review.BriefSection, 0, len(stored))
	for _, sec := range stored {
		sections = append(sections, review.BriefSection{
			Name:      sec.Name,
			Path:      sec.Path,
			Bytes:     sec.Bytes,
			Truncated: sec.Truncated,
			Omitted:   sec.Omitted,
			Lines:     sec.Lines,
		})
	}
	result := review.ReviewBrief{
		GuideVersion: review.ReviewGuideVersion,
		Effort:       effort,
		Instructions: instructions,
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
		HeadSHA:  pr.HeadSHA,
		BaseSHA:  info.BaseSHA,
		Worktree: info.Dir,
		BriefDir: dir,
		Context:  resolved,
		Sections: sections,
		Notes:    notes,
	}
	// The fallback context already carries the PR description; do not repeat it
	// in PR.Description. Then drop the description or preview the context until
	// the manifest fits the compact budget.
	if result.Context.Fallback && result.Context.Description != "" {
		result.PR.Description = ""
	}
	if manifestBytes(result) >= manifestBudget {
		result.PR.Description = ""
		if manifestBytes(result) >= manifestBudget {
			result.Context = contextPreview(resolved, contextMarkdown)
		}
	}
	return result, nil
}

const manifestBudget = 8 << 10

func manifestBytes(brief review.ReviewBrief) int {
	data, err := json.Marshal(brief)
	if err != nil {
		return 0
	}
	return len(data)
}

func renderBriefContext(c review.ResolvedContext, description string) string {
	var out strings.Builder
	fmt.Fprintf(&out, "Source: %s\n\n", c.Source)
	if c.Fallback {
		out.WriteString("The PR description is a weak fallback used only because no explicit context was provided.\n\n")
	}
	if len(c.Entries) == 0 {
		out.WriteString(c.Description)
		if c.Description != "" && !strings.HasSuffix(c.Description, "\n") {
			out.WriteByte('\n')
		}
		return out.String()
	}
	for _, entry := range c.Entries {
		fmt.Fprintf(&out, "## %s: %s\n\n", entry.ID, entry.Title)
		fmt.Fprintf(&out, "- Source: %s\n", entry.Source)
		if entry.URL != "" {
			fmt.Fprintf(&out, "- URL: %s\n", entry.URL)
		}
		out.WriteByte('\n')
		out.WriteString(entry.Body)
		if entry.Body != "" && !strings.HasSuffix(entry.Body, "\n") {
			out.WriteByte('\n')
		}
		out.WriteByte('\n')
	}
	if description != "" {
		out.WriteString("## PR description\n\n")
		out.WriteString(description)
		if !strings.HasSuffix(description, "\n") {
			out.WriteByte('\n')
		}
	}
	return out.String()
}

const contextPreviewRunes = 800

func contextPreview(c review.ResolvedContext, rendered string) review.ResolvedContext {
	runes := []rune(rendered)
	if len(runes) > contextPreviewRunes {
		runes = append(runes[:contextPreviewRunes], '…')
	}
	return review.ResolvedContext{
		Source:     c.Source,
		Fallback:   c.Fallback,
		Entries:    []contextstore.Entry{},
		EntryCount: len(c.Entries),
		Preview:    string(runes),
	}
}

type readBriefArgs struct {
	Repo    string `json:"repo"`
	Number  int    `json:"number"`
	Section string `json:"section"`
	Offset  *int   `json:"offset"`
	Limit   *int   `json:"limit"`
}

func (s *Server) mcpReadBrief(_ context.Context, raw json.RawMessage) (any, error) {
	var args readBriefArgs
	if err := json.Unmarshal(raw, &args); err != nil {
		return nil, mcp.Errorf("invalid_input", "invalid read_brief arguments")
	}
	tracked, number, err := s.reviewTarget(args.Repo, args.Number)
	if err != nil {
		return nil, err
	}
	if s.briefs == nil {
		return nil, mcp.Errorf("internal_error", "The brief store is not configured")
	}
	offset := 0
	if args.Offset != nil {
		offset = *args.Offset
	}
	limit := briefstore.DefaultReadLines
	if args.Limit != nil {
		limit = *args.Limit
		if limit > briefstore.MaxReadLines {
			limit = briefstore.MaxReadLines
		}
	}
	result, err := s.briefs.ReadSection(tracked.Owner, tracked.Name, number, args.Section, offset, limit)
	if err != nil {
		var storeErr *briefstore.Error
		if errors.As(err, &storeErr) {
			return nil, &mcp.Error{Code: storeErr.Code, Message: storeErr.Message}
		}
		return nil, mcp.Errorf("internal_error", "failed to read brief section: %v", err)
	}
	return result, nil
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
	Replace    bool               `json:"replace"`
	Verdict    *review.Verdict    `json:"verdict"`
	Findings   []submittedFinding `json:"findings"`
}

type savedFinding struct {
	ID       string `json:"id"`
	Severity string `json:"severity"`
	Title    string `json:"title"`
	File     string `json:"file"`
}

type saveReviewResult struct {
	SafeToMerge    bool           `json:"safeToMerge"`
	Summary        string         `json:"summary,omitempty"`
	Kept           int            `json:"kept"`
	Dropped        int            `json:"dropped"`
	Unverified     int            `json:"unverified"`
	DroppedReasons []string       `json:"droppedReasons,omitempty"`
	Findings       []savedFinding `json:"findings"`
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
	submitted := review.Review{Verdict: *args.Verdict, Findings: findings}
	if err := review.Validate(submitted); err != nil {
		return nil, mcp.Errorf("invalid_input", "%s", err.Error())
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
	if _, exists := s.artifacts.Get(tracked.Owner, tracked.Name, number, pr.HeadSHA, "review"); exists && !args.Replace {
		return nil, mcp.Errorf("review_exists", "a review already exists for head %s; pass replace: true to overwrite it or run the next cycle on a new head", pr.HeadSHA)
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
	guidelineDocs, err := review.GuidelineDocs(ctx, info.Dir)
	if err != nil {
		s.logger.Warn("guideline read failed", "repo", tracked.Owner+"/"+tracked.Name, "number", number, "err", err)
	}
	grounding := review.Grounding{Files: files, Guidelines: guidelineDocs}

	sanitized := review.Sanitize(submitted, grounding)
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
	if s.briefs != nil {
		if err := s.briefs.RemovePR(tracked.Owner, tracked.Name, number); err != nil {
			s.logger.Warn("brief cleanup failed", "repo", tracked.Owner+"/"+tracked.Name, "number", number, "err", err)
		}
	}
	if err := s.worktrees.Remove(ctx, tracked, number); err != nil {
		s.logger.Warn("worktree cleanup failed", "repo", tracked.Owner+"/"+tracked.Name, "number", number, "err", err)
	}
	saved := make([]savedFinding, 0, len(sanitized.Findings))
	for _, finding := range sanitized.Findings {
		saved = append(saved, savedFinding{
			ID:       finding.ID,
			Severity: string(finding.Severity),
			Title:    finding.Title,
			File:     finding.File,
		})
	}
	seenReasons := map[string]bool{}
	reasons := make([]string, 0, len(sanitized.Dropped))
	for _, dropped := range sanitized.Dropped {
		if seenReasons[dropped.Reason] {
			continue
		}
		seenReasons[dropped.Reason] = true
		reasons = append(reasons, dropped.Reason)
	}
	return saveReviewResult{
		SafeToMerge:    sanitized.Verdict.SafeToMerge,
		Summary:        sanitized.Verdict.Summary,
		Kept:           len(sanitized.Findings),
		Dropped:        len(sanitized.Dropped),
		Unverified:     sanitized.Unverified,
		DroppedReasons: reasons,
		Findings:       saved,
	}, nil
}

type deleteFindingArgs struct {
	Repo      string `json:"repo"`
	Number    int    `json:"number"`
	FindingID string `json:"findingID"`
}

type deleteFindingResult struct {
	Removed     string `json:"removed"`
	Kept        int    `json:"kept"`
	SafeToMerge bool   `json:"safeToMerge"`
	Overridden  bool   `json:"overridden"`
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
		Removed:     findingID,
		Kept:        len(updated.Review.Findings),
		SafeToMerge: updated.Review.Verdict.SafeToMerge,
		Overridden:  updated.Review.Verdict.Overridden,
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
	if s.briefs != nil {
		if err := s.briefs.RemovePR(tracked.Owner, tracked.Name, number); err != nil {
			return nil, mcp.Errorf("internal_error", "failed to remove review brief: %v", err)
		}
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
	if len(runes) > review.MaxSignatureRunes {
		value = string(runes[:review.MaxSignatureRunes])
	}
	return value
}
