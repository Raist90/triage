package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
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
	ledger, err := s.reconcileDismissals(ctx, tracked.Owner, tracked.Name, number, info.Dir, pr.HeadSHA)
	if err != nil {
		return nil, mcp.Errorf("internal_error", "failed to reconcile dismissals: %v", err)
	}
	unified, err := s.loadDiff(ctx, tracked.Owner, tracked.Name, number, pr.HeadSHA, true)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	guidelineDocs, err := review.GuidelineDocs(ctx, info.Dir)
	if err != nil {
		return nil, mcp.Errorf("internal_error", "failed to read repository guidelines: %v", err)
	}
	files := diff.Parse(unified)
	budgets := review.BudgetsFor(effort)
	changed, diffText, notes := review.BuildBoundedDiff(files, unified, budgets)
	instructions := review.InstructionsFor(effort)
	guidelinesText := review.BoundedGuidelines(review.RenderGuidelines(guidelineDocs), budgets)

	resolved, err := s.resolveContext(tracked.Owner, tracked.Name, number, pr)
	if err != nil {
		return nil, mcp.Errorf("internal_error", "context store failed: %v", err)
	}
	contextMarkdown := renderBriefContext(resolved, pr.Description)
	changedJSON, err := json.MarshalIndent(changed, "", "  ")
	if err != nil {
		return nil, mcp.Errorf("internal_error", "failed to encode changed files: %v", err)
	}
	changedJSON = append(changedJSON, '\n')

	briefFiles := []briefstore.File{
		{Name: "instructions", Filename: "instructions.md", Body: instructions},
		{Name: "guidelines", Filename: "guidelines.md", Body: guidelinesText.Text, Truncated: guidelinesText.Truncated, Omitted: guidelinesText.Omitted},
		{Name: "context", Filename: "context.md", Body: contextMarkdown},
		{Name: "changed-files", Filename: "changed-files.json", Body: string(changedJSON)},
		{Name: "diff", Filename: "diff.patch", Body: diffText.Text, Truncated: diffText.Truncated, Omitted: diffText.Omitted},
	}
	if active := activeDismissals(ledger); len(active) > 0 {
		dismissedText := review.BuildDismissedFindings(active, dismissedFindingsBudget)
		briefFiles = append(briefFiles, briefstore.File{
			Name:      "dismissed-findings",
			Filename:  "dismissed-findings.md",
			Body:      dismissedText.Text,
			Truncated: dismissedText.Truncated,
			Omitted:   dismissedText.Omitted,
		})
		if len(dismissedText.Omitted) > 0 {
			notes = append(notes, "dismissed findings omitted to fit the brief budget: "+strings.Join(dismissedText.Omitted, ", "))
		}
	}
	dir, stored, err := s.briefs.Write(tracked.Owner, tracked.Name, number, pr.HeadSHA, briefFiles)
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
	// in PR.Description. Then bound the manifest fields and drop or preview
	// content until the response fits the compact budget.
	if result.Context.Fallback && result.Context.Description != "" {
		result.PR.Description = ""
	}
	compactManifest(&result, resolved, contextMarkdown)
	return result, nil
}

const (
	manifestBudget              = 8 << 10
	manifestMaxTitleRunes       = 200
	manifestMaxOmittedFiles     = 20
	manifestMaxOmittedPathRunes = 200
	manifestMaxNoteRunes        = 400
	manifestMaxNotes            = 8
	dismissedFindingsBudget     = 8 << 10
)

func activeDismissals(entries []review.DismissedFinding) []review.DismissedFinding {
	active := make([]review.DismissedFinding, 0, len(entries))
	for _, entry := range entries {
		if entry.InvalidatedHead == "" {
			active = append(active, entry)
		}
	}
	return active
}

// compactManifest bounds every variable field in the compact review manifest,
// then drops optional content until the whole response fits manifestBudget.
// Fields that had to be cut are recorded in Notes.
func compactManifest(result *review.ReviewBrief, resolved review.ResolvedContext, rendered string) {
	boundManifestFields(result)
	appendNote := func(note string) {
		if len(result.Notes) >= manifestMaxNotes {
			result.Notes = append(result.Notes[:manifestMaxNotes-1], "... additional notes truncated to fit the compact manifest")
			return
		}
		result.Notes = append(result.Notes, note)
	}
	if manifestBytes(*result) >= manifestBudget {
		if result.PR.Description != "" {
			result.PR.Description = ""
			appendNote("PR description omitted from manifest; full text is in the context section")
		}
	}
	if manifestBytes(*result) >= manifestBudget {
		hadFullContext := len(result.Context.Entries) > 0 || result.Context.Description != ""
		result.Context = contextPreview(resolved, rendered)
		if hadFullContext {
			appendNote("context replaced with a preview; full context is in the context section")
		}
	}
	if manifestBytes(*result) >= manifestBudget {
		result.Notes = nil
		for index := range result.Sections {
			result.Sections[index].Omitted = nil
		}
		if title, cut := truncateRunes(result.PR.Title, 80); cut {
			result.PR.Title = title
		}
		if result.Context.Preview != "" {
			result.Context.Preview, _ = truncateRunes(result.Context.Preview, 200)
		}
		if manifestBytes(*result) >= manifestBudget {
			result.Context = review.ResolvedContext{
				Source:   result.Context.Source,
				Fallback: result.Context.Fallback,
			}
			result.PR.Title, _ = truncateRunes(result.PR.Title, 40)
			result.PR.Description = ""
			result.PR.URL = ""
			result.Context.EntryCount = 0
		}
		result.Notes = []string{"manifest trimmed to fit the 8 KB compact budget; dropped notes, omitted lists or context preview are in the brief files"}
		for manifestBytes(*result) >= manifestBudget && len(result.PR.Title) > 0 {
			title := []rune(result.PR.Title)
			result.PR.Title = string(title[:len(title)/2])
		}
	}
}

func boundManifestFields(result *review.ReviewBrief) {
	if title, cut := truncateRunes(result.PR.Title, manifestMaxTitleRunes); cut {
		result.PR.Title = title
		result.Notes = append(result.Notes, fmt.Sprintf("PR title truncated to %d characters", manifestMaxTitleRunes))
	}
	for index := range result.Sections {
		section := &result.Sections[index]
		if len(section.Omitted) == 0 {
			continue
		}
		total := len(section.Omitted)
		omitted := make([]string, 0, min(total, manifestMaxOmittedFiles))
		pathsTruncated := false
		for _, path := range section.Omitted {
			if len(omitted) >= manifestMaxOmittedFiles {
				break
			}
			trimmed, cut := truncateRunes(path, manifestMaxOmittedPathRunes)
			if cut {
				pathsTruncated = true
			}
			omitted = append(omitted, trimmed)
		}
		if len(omitted) < total {
			section.Omitted = omitted
			result.Notes = append(result.Notes, fmt.Sprintf("%s omitted list truncated to %d of %d files", section.Name, len(omitted), total))
		} else if pathsTruncated {
			section.Omitted = omitted
		}
		if pathsTruncated {
			result.Notes = append(result.Notes, fmt.Sprintf("%s omitted paths truncated to %d characters", section.Name, manifestMaxOmittedPathRunes))
		}
	}
	if len(result.Notes) > manifestMaxNotes {
		result.Notes = append(result.Notes[:manifestMaxNotes-1], "... additional notes truncated to fit the compact manifest")
	}
	for index, note := range result.Notes {
		trimmed, cut := truncateRunes(note, manifestMaxNoteRunes)
		if cut {
			result.Notes[index] = trimmed
		}
	}
}

func truncateRunes(value string, limit int) (string, bool) {
	runes := []rune(value)
	if len(runes) <= limit {
		return value, false
	}
	return string(runes[:limit]) + "…", true
}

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
	Dismissed      int            `json:"dismissed,omitempty"`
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
	previous, exists := s.artifacts.Get(tracked.Owner, tracked.Name, number, pr.HeadSHA, "review")
	if exists && !args.Replace {
		return nil, mcp.Errorf("review_exists", "a review already exists for head %s; pass replace: true to overwrite it or run the next cycle on a new head", pr.HeadSHA)
	}
	if s.worktrees == nil {
		return nil, mcp.Errorf("worktree_failed", "The worktree manager is not configured")
	}
	info, err := s.worktrees.Ensure(ctx, tracked, number, pr.HeadSHA, pr.BaseBranch)
	if err != nil {
		return nil, worktreeToolError(err)
	}
	ledger, err := s.reconcileDismissals(ctx, tracked.Owner, tracked.Name, number, info.Dir, pr.HeadSHA)
	if err != nil {
		return nil, mcp.Errorf("internal_error", "failed to reconcile dismissals: %v", err)
	}
	unified, err := s.loadDiff(ctx, tracked.Owner, tracked.Name, number, pr.HeadSHA, false)
	if err != nil {
		return nil, mcpToolError(s.providerError(err))
	}
	files := parseGroundedFiles(unified)
	guidelineDocs, err := review.GuidelineDocs(ctx, info.Dir)
	if err != nil {
		return nil, mcp.Errorf("internal_error", "failed to read repository guidelines: %v", err)
	}
	grounding := review.Grounding{Files: files, Guidelines: guidelineDocs}

	sanitized := review.Sanitize(submitted, grounding)
	var previousFindings []review.Finding
	var previousDismissed []review.DismissedFinding
	if exists && previous != nil && previous.Review != nil {
		previousFindings = previous.Review.Findings
		previousDismissed = previous.Review.Dismissed
	}
	sanitized.Findings = review.AssignFindingKeys(sanitized.Findings, previousFindings, previousDismissed, ledger)
	if exists && previous != nil && previous.Review != nil {
		preserveFindingIDs(sanitized.Findings, previous.Review.Findings, previous.Review.Dismissed)
	}
	active := activeDismissals(ledger)
	dismissedCount := 0
	keptFindings := make([]review.Finding, 0, len(sanitized.Findings))
	for _, finding := range sanitized.Findings {
		matched := false
		for _, entry := range active {
			if review.MatchesDismissal(finding, entry) {
				matched = true
				break
			}
		}
		if matched {
			dismissedCount++
			continue
		}
		keptFindings = append(keptFindings, finding)
	}
	sanitized.Findings = keptFindings
	sanitized.Dismissed = ledger
	applyDismissalVerdictRule(&sanitized)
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
		Dismissed:      dismissedCount,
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

// preserveFindingIDs keeps IDs for findings that already existed in the review
// being replaced and allocates fresh IDs for new findings. Published comment
// markers are keyed by finding ID only, so reusing an old ID for a different
// finding would let publish skip it. IDs in the previous artifact's Dismissed
// list are occupied because they may also have published markers.
func preserveFindingIDs(findings []review.Finding, previous []review.Finding, previousDismissed []review.DismissedFinding) {
	previousIDs := make(map[string]string, len(previous))
	occupied := map[string]bool{}
	maxID := 0
	for _, finding := range previous {
		if number, ok := findingIDNumber(finding.ID); ok && number > maxID {
			maxID = number
		}
		if finding.ID == "" {
			continue
		}
		occupied[finding.ID] = true
		key := findingIdentity(finding)
		if _, exists := previousIDs[key]; !exists {
			previousIDs[key] = finding.ID
		}
	}
	for _, entry := range previousDismissed {
		if number, ok := findingIDNumber(entry.Finding.ID); ok && number > maxID {
			maxID = number
		}
		if entry.Finding.ID != "" {
			occupied[entry.Finding.ID] = true
		}
	}
	assigned := make([]string, len(findings))
	used := map[string]bool{}
	for index, finding := range findings {
		if id, ok := previousIDs[findingIdentity(finding)]; ok && !used[id] {
			assigned[index] = id
			used[id] = true
		}
	}
	next := maxID + 1
	for index := range findings {
		if assigned[index] != "" {
			continue
		}
		for used[fmt.Sprintf("F%d", next)] || occupied[fmt.Sprintf("F%d", next)] {
			next++
		}
		id := fmt.Sprintf("F%d", next)
		next++
		assigned[index] = id
		used[id] = true
	}
	for index := range findings {
		findings[index].ID = assigned[index]
	}
}

func findingIdentity(finding review.Finding) string {
	return strings.Join([]string{
		finding.File,
		string(finding.Category),
		strings.ToLower(strings.Join(strings.Fields(finding.Title), " ")),
		strconv.Itoa(finding.Line),
		strings.Join(strings.Fields(finding.Evidence), " "),
	}, "\x00")
}

func findingIDNumber(id string) (int, bool) {
	if !strings.HasPrefix(id, "F") {
		return 0, false
	}
	number, err := strconv.Atoi(strings.TrimPrefix(id, "F"))
	if err != nil || number <= 0 {
		return 0, false
	}
	return number, true
}

func parseGroundedFiles(unified []byte) []diff.File {
	files := diff.Parse(unified)
	for index := range files {
		files[index].Kinds = diff.Kinds(files[index].Path)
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
