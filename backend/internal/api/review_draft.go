package api

import (
	"context"
	"net/http"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/review"
)

type publishDraftInput struct {
	PRPath
	Body publishDraftRequest
}

type publishDraftRequest struct {
	ActionID string `json:"actionID" doc:"Review action whose findings to publish"`
	Replace  bool   `json:"replace,omitempty" doc:"Replace the viewer's Triage-authored pending review, if one exists"`
}

type publishDraftOutput struct {
	Body publishDraftResponse
}

type publishDraftResponse struct {
	OK       bool  `json:"ok"`
	ReviewID int64 `json:"reviewID" doc:"GitHub's id for the pending review"`
	Comments int   `json:"comments" doc:"Inline comments the draft carries"`
}

// publishReviewDraft serves POST /pr/{owner}/{repo}/{number}/review/draft. It
// turns the artifact's findings into one pending review on GitHub. Nothing is
// visible to anyone else until the review is submitted.
func (s *Server) publishReviewDraft(ctx context.Context, in *publishDraftInput) (*publishDraftOutput, error) {
	action, tracked, err := s.resolveAction(&actionInput{PRPath: in.PRPath, ActionID: in.Body.ActionID})
	if err != nil {
		return nil, err
	}
	if action.Kind != actions.KindReview {
		return nil, errorf(http.StatusBadRequest, codeBadRequest, "only review actions carry findings")
	}

	// The artifact is looked up by head SHA and comments are anchored into the
	// current diff, so the head must be fresh: a cached SHA would pair an old
	// commit with a newer diff, skipping findings or drawing a 422 from GitHub.
	pr, err := s.prMetadata(ctx, in.Owner, in.Repo, in.Number, true)
	if err != nil {
		return nil, s.providerError(err)
	}
	if pr.HeadSHA == "" {
		return nil, errorf(http.StatusBadGateway, codeGitHub, "GitHub did not report the head commit")
	}

	artifact, found := s.artifacts.Get(tracked.Owner, tracked.Name, in.Number, pr.HeadSHA, action.ID)
	if !found {
		if _, stale := s.artifacts.Latest(tracked.Owner, tracked.Name, in.Number, action.ID); stale {
			return nil, errorf(http.StatusConflict, codeReviewStale, "This review is from an older commit. Re-run it.")
		}
		return nil, errorf(http.StatusNotFound, codeNotFound, "review artifact not found")
	}
	if artifact.Review == nil {
		return nil, errorf(http.StatusUnprocessableEntity, codeBadRequest, "This artifact has no findings to publish.")
	}

	// The side comes from the same cached diff the review was validated
	// against, so a comment can only anchor to a line a hunk renders.
	unified, err := s.loadDiff(ctx, in.Owner, in.Repo, in.Number, pr.HeadSHA, false)
	if err != nil {
		return nil, s.providerError(err)
	}
	files := diff.Parse(unified)

	// A submitted review's comments are public, so the PR-wide list is the
	// record of what was already published. Publishing again must not create a
	// second copy of every finding.
	published, err := s.github.ListReviewComments(ctx, in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, s.providerError(err)
	}
	publishedFindings := publishedFindingIDs(published)

	comments := make([]github.DraftComment, 0, len(artifact.Review.Findings))
	for _, finding := range artifact.Review.Findings {
		// Praise has no action for the author, so it stays in Triage.
		if finding.Severity == review.SeverityPraise {
			continue
		}
		if finding.ID != "" {
			if _, done := publishedFindings[finding.ID]; done {
				continue
			}
		}
		body := review.CommentBody(finding)
		if body == "" {
			continue
		}
		side, ok := review.CommentTarget(files, finding)
		if !ok {
			continue
		}
		comments = append(comments, github.DraftComment{
			Body: body,
			Path: finding.File,
			Line: finding.Line,
			Side: side,
		})
	}
	if len(comments) == 0 {
		return nil, errorf(http.StatusUnprocessableEntity, codeBadRequest, "This review has no findings that can be published.")
	}

	// GitHub allows one pending review per pull request, so a replacement
	// cannot be created alongside the old draft. The draft is therefore
	// discarded before the new review exists, not atomically: if
	// CreatePendingReview then fails, the previous draft is already gone and
	// the error below says so. A plain publish refuses rather than deleting a
	// draft at all; a replace may discard pending drafts only when Triage
	// created them, since one carrying hand-written comments is the user's work.
	pending, err := s.github.ListPendingReviews(ctx, in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, s.providerError(err)
	}
	if len(pending) > 0 {
		if !in.Body.Replace {
			return nil, errorf(http.StatusConflict, codeConflict, "You already have a pending review on this pull request. Submit or discard it first.")
		}
		for _, reviewID := range pending {
			draft, err := s.github.ListReviewCommentsForReview(ctx, in.Owner, in.Repo, in.Number, reviewID)
			if err != nil {
				return nil, s.providerError(err)
			}
			if !triageDraft(draft) {
				return nil, errorf(http.StatusConflict, codeConflict, "You have a pending review on this pull request that Triage did not create. Submit or discard it first.")
			}
		}
		for _, reviewID := range pending {
			if err := s.github.DeletePendingReview(ctx, in.Owner, in.Repo, in.Number, reviewID); err != nil {
				return nil, s.reviewError(err)
			}
		}
	}

	reviewID, err := s.github.CreatePendingReview(ctx, in.Owner, in.Repo, in.Number, pr.HeadSHA, comments)
	if err != nil {
		mapped := s.reviewError(err)
		if len(pending) > 0 {
			if apiErr, ok := mapped.(*apiError); ok {
				return nil, errorf(apiErr.status, apiErr.ErrorEnvelope.Error.Code, "The previous draft was discarded; publish again to recreate it. "+apiErr.Error())
			}
		}
		return nil, mapped
	}

	s.invalidateComments(in.Owner, in.Repo, in.Number)
	s.invalidatePR(in.Owner, in.Repo, in.Number)
	return &publishDraftOutput{Body: publishDraftResponse{OK: true, ReviewID: reviewID, Comments: len(comments)}}, nil
}

// publishedFindingIDs collects the findings already published as inline
// comments. An outdated comment no longer anchors on the current diff, so it
// does not count: the finding is publishable again at its current line.
func publishedFindingIDs(comments []github.InlineComment) map[string]struct{} {
	ids := make(map[string]struct{}, len(comments))
	for _, comment := range comments {
		if comment.Outdated {
			continue
		}
		if findingID, _ := review.ParseFindingMarker(comment.Body); findingID != "" {
			ids[findingID] = struct{}{}
		}
	}
	return ids
}

// triageDraft reports whether a pending review was created by Triage: it
// carries at least one inline comment and every comment has a finding marker.
// A draft with a hand-written comment, or with no comments at all, belongs to
// the user and is never discarded on their behalf.
func triageDraft(comments []github.InlineComment) bool {
	if len(comments) == 0 {
		return false
	}
	for _, comment := range comments {
		if findingID, _ := review.ParseFindingMarker(comment.Body); findingID == "" {
			return false
		}
	}
	return true
}

// discardReviewDraft serves DELETE /pr/{owner}/{repo}/{number}/review/draft.
// Only unsubmitted reviews can be deleted, which is exactly what a pending
// review is.
func (s *Server) discardReviewDraft(ctx context.Context, in *prTargetInput) (*clearedOutput, error) {
	pending, err := s.github.ListPendingReviews(ctx, in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, s.providerError(err)
	}

	cleared := 0
	for _, reviewID := range pending {
		if err := s.github.DeletePendingReview(ctx, in.Owner, in.Repo, in.Number, reviewID); err != nil {
			s.invalidateComments(in.Owner, in.Repo, in.Number)
			s.invalidatePR(in.Owner, in.Repo, in.Number)
			return nil, s.reviewError(err)
		}
		cleared++
	}

	s.invalidateComments(in.Owner, in.Repo, in.Number)
	s.invalidatePR(in.Owner, in.Repo, in.Number)
	return &clearedOutput{Body: clearedResponse{Cleared: cleared}}, nil
}
