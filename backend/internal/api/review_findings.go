package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/github"
)

type setFindingDismissedInput struct {
	PRPath
	FindingID string `path:"findingID" doc:"Review finding id such as F3"`
	Body      setFindingDismissedRequest
}

type setFindingDismissedRequest struct {
	Dismissed *bool `json:"dismissed" doc:"true to dismiss the finding, false to restore it"`
}

type setFindingDismissedOutput struct {
	Body setFindingDismissedResponse
}

type setFindingDismissedResponse struct {
	FindingID string `json:"findingID"`
	Dismissed bool   `json:"dismissed"`
}

// setFindingDismissed serves PATCH /pr/{owner}/{repo}/{number}/review/findings/{findingID}.
// The flag lives on the current-head Review artifact, so a replaced review,
// a new head or clearing artifacts forgets it. Only the user changes it here;
// no MCP tool writes this field.
func (s *Server) setFindingDismissed(ctx context.Context, in *setFindingDismissedInput) (*setFindingDismissedOutput, error) {
	if in.Body.Dismissed == nil {
		return nil, errorf(http.StatusBadRequest, codeBadRequest, `body must be {"dismissed": true|false}`)
	}
	tracked, ok := s.findRepo(in.Owner, in.Repo)
	if !ok {
		return nil, errorf(http.StatusBadRequest, codeRepoNotConfigured, "repository is not tracked")
	}
	if s.artifacts == nil {
		return nil, errorf(http.StatusServiceUnavailable, codeInternal, "artifact store is not configured")
	}
	if s.github == nil {
		return nil, errorf(http.StatusServiceUnavailable, codeGitHub, "GitHub is not configured")
	}

	// Dismissals anchor to the current head, so a cached SHA could flip a
	// flag on an artifact the user is no longer looking at.
	pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, in.Number, true)
	if err != nil {
		return nil, s.providerError(err)
	}
	if pr.HeadSHA == "" {
		return nil, errorf(http.StatusBadGateway, codeGitHub, "GitHub did not report the head commit")
	}

	artifact, found := s.artifacts.Get(tracked.Owner, tracked.Name, in.Number, pr.HeadSHA, "review")
	if !found {
		if _, stale := s.artifacts.Latest(tracked.Owner, tracked.Name, in.Number, "review"); stale {
			return nil, errorf(http.StatusConflict, codeReviewStale, "This review is from an older commit. Run a new review.")
		}
		return nil, errorf(http.StatusNotFound, codeNotFound, "review artifact not found")
	}
	if artifact.Review == nil {
		return nil, errorf(http.StatusNotFound, codeNotFound, "review artifact has no findings")
	}
	exists := false
	for _, finding := range artifact.Review.Findings {
		if finding.ID == in.FindingID {
			exists = true
			break
		}
	}
	if !exists {
		return nil, errorf(http.StatusNotFound, codeNotFound, fmt.Sprintf("finding %s not found", in.FindingID))
	}

	dismissed := *in.Body.Dismissed
	if dismissed {
		// A finding that already has a live inline comment cannot be silently
		// withdrawn: the pending draft would still carry it and a submitted
		// comment is public. Outdated comments no longer anchor, so they do
		// not block, matching the publish rule.
		live, err := s.liveFindingIDs(ctx, tracked.Owner, tracked.Name, in.Number)
		if err != nil {
			return nil, s.providerError(err)
		}
		if _, published := live[in.FindingID]; published {
			return nil, errorf(http.StatusConflict, codeConflict, fmt.Sprintf("Finding %s already has an inline review comment on GitHub. Delete the comment or discard the draft first.", in.FindingID))
		}
	}

	_, err = s.artifacts.Update(tracked.Owner, tracked.Name, in.Number, pr.HeadSHA, "review", func(current *actions.Artifact) error {
		if current.Review == nil {
			return errorf(http.StatusNotFound, codeNotFound, "review artifact has no findings")
		}
		for index := range current.Review.Findings {
			if current.Review.Findings[index].ID == in.FindingID {
				current.Review.Findings[index].Dismissed = dismissed
				return nil
			}
		}
		return errorf(http.StatusNotFound, codeNotFound, fmt.Sprintf("finding %s not found", in.FindingID))
	})
	if err != nil {
		if errors.Is(err, actions.ErrNotFound) {
			return nil, errorf(http.StatusNotFound, codeNotFound, "review artifact not found")
		}
		var apiErr *apiError
		if errors.As(err, &apiErr) {
			return nil, apiErr
		}
		s.logger.Error("failed to update review finding", "err", err)
		return nil, errorf(http.StatusInternalServerError, codeInternal, "failed to update review finding")
	}

	return &setFindingDismissedOutput{Body: setFindingDismissedResponse{
		FindingID: in.FindingID,
		Dismissed: dismissed,
	}}, nil
}

// liveFindingIDs collects findings that already have a non-outdated inline
// comment on GitHub, from submitted review comments and pending drafts alike.
func (s *Server) liveFindingIDs(ctx context.Context, owner, repo string, number int) (map[string]struct{}, error) {
	comments, err := s.github.ListReviewComments(ctx, owner, repo, number)
	if err != nil {
		return nil, err
	}
	pending, err := s.github.ListPendingReviews(ctx, owner, repo, number)
	if err != nil {
		return nil, err
	}
	all := append([]github.InlineComment{}, comments...)
	for _, reviewID := range pending {
		draft, err := s.github.ListReviewCommentsForReview(ctx, owner, repo, number, reviewID)
		if err != nil {
			return nil, err
		}
		all = append(all, draft...)
	}
	return publishedFindingIDs(all), nil
}
