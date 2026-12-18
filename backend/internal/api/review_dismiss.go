package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/dismissstore"
	"github.com/Raist90/triage/backend/internal/review"
)

type reviewReviewOutput struct {
	Body review.Review
}

type dismissFindingInput struct {
	PRPath
	FindingID string `path:"findingID" pattern:"^[A-Za-z0-9_-]+$" doc:"Current-head finding id, such as F1"`
}

type restoreFindingInput struct {
	PRPath
	Key string `path:"key" pattern:"^[A-Za-z0-9_-]+$" doc:"Stable finding key, such as K1"`
}

// dismissFinding serves POST /pr/{owner}/{repo}/{number}/review/findings/{findingID}/dismiss.
// Only the user calls this route; it records a durable dismissal and removes
// the finding from the current-head artifact's active findings.
func (s *Server) dismissFinding(ctx context.Context, in *dismissFindingInput) (*reviewReviewOutput, error) {
	tracked, head, artifact, err := s.currentReviewArtifact(ctx, in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, err
	}
	if s.dismissals == nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "dismissal store is not configured")
	}
	current := artifact.Review
	ledger, err := s.dismissals.List(tracked.Owner, tracked.Name, in.Number)
	if err != nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, fmt.Sprintf("failed to read dismissals: %v", err))
	}
	keyed := review.AssignFindingKeys(current.Findings, current.Findings, current.Dismissed, ledger)
	index := -1
	for i, finding := range keyed {
		if finding.ID == in.FindingID {
			index = i
			break
		}
	}
	if index < 0 {
		return nil, errorf(http.StatusNotFound, codeNotFound, fmt.Sprintf("finding %s does not exist", in.FindingID))
	}
	snapshot := keyed[index]
	if _, err := s.dismissals.Add(tracked.Owner, tracked.Name, in.Number, head, review.DismissedFinding{
		Key:     snapshot.Key,
		Finding: snapshot,
	}); err != nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, fmt.Sprintf("failed to store dismissal: %v", err))
	}
	updatedLedger, err := s.dismissals.List(tracked.Owner, tracked.Name, in.Number)
	if err != nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, fmt.Sprintf("failed to read dismissals: %v", err))
	}
	updated, err := s.artifacts.Update(tracked.Owner, tracked.Name, in.Number, head, "review", func(artifact *actions.Artifact) error {
		if artifact.Review == nil {
			return errorf(http.StatusNotFound, codeNotFound, "review artifact has no findings")
		}
		withKeys := review.AssignFindingKeys(artifact.Review.Findings, artifact.Review.Findings, artifact.Review.Dismissed, updatedLedger)
		remove := -1
		for i, finding := range withKeys {
			if finding.ID == in.FindingID {
				remove = i
				break
			}
		}
		if remove < 0 {
			return errorf(http.StatusNotFound, codeNotFound, fmt.Sprintf("finding %s does not exist", in.FindingID))
		}
		withKeys = append(withKeys[:remove], withKeys[remove+1:]...)
		if withKeys == nil {
			withKeys = []review.Finding{}
		}
		artifact.Review.Findings = withKeys
		artifact.Review.Dismissed = updatedLedger
		applyDismissalVerdictRule(artifact.Review)
		return nil
	})
	if err != nil {
		if errors.Is(err, actions.ErrNotFound) {
			return nil, errorf(http.StatusNotFound, codeNotFound, "review artifact not found")
		}
		var apiErr *apiError
		if errors.As(err, &apiErr) {
			return nil, apiErr
		}
		return nil, errorf(http.StatusInternalServerError, codeInternal, fmt.Sprintf("failed to update review: %v", err))
	}
	if updated.Review == nil {
		return nil, errorf(http.StatusNotFound, codeNotFound, "review artifact has no findings")
	}
	return &reviewReviewOutput{Body: *updated.Review}, nil
}

// restoreFinding serves DELETE /pr/{owner}/{repo}/{number}/review/dismissed/{key}.
// It forgets the durable dismissal so a later review can report the concern
// again; it never reinserts the snapshot into active findings.
func (s *Server) restoreFinding(ctx context.Context, in *restoreFindingInput) (*reviewReviewOutput, error) {
	tracked, head, _, err := s.currentReviewArtifact(ctx, in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, err
	}
	if s.dismissals == nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "dismissal store is not configured")
	}
	ledger, err := s.dismissals.List(tracked.Owner, tracked.Name, in.Number)
	if err != nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, fmt.Sprintf("failed to read dismissals: %v", err))
	}
	found := false
	for _, entry := range ledger {
		if entry.Key == in.Key {
			found = true
			break
		}
	}
	if !found {
		return nil, errorf(http.StatusNotFound, codeNotFound, fmt.Sprintf("dismissal %s does not exist", in.Key))
	}
	if _, err := s.dismissals.Remove(tracked.Owner, tracked.Name, in.Number, in.Key); err != nil {
		if errors.Is(err, dismissstore.ErrNotFound) {
			return nil, errorf(http.StatusNotFound, codeNotFound, fmt.Sprintf("dismissal %s does not exist", in.Key))
		}
		return nil, errorf(http.StatusInternalServerError, codeInternal, fmt.Sprintf("failed to remove dismissal: %v", err))
	}
	updated, err := s.artifacts.Update(tracked.Owner, tracked.Name, in.Number, head, "review", func(artifact *actions.Artifact) error {
		if artifact.Review == nil {
			return errorf(http.StatusNotFound, codeNotFound, "review artifact has no findings")
		}
		kept := make([]review.DismissedFinding, 0, len(artifact.Review.Dismissed))
		for _, entry := range artifact.Review.Dismissed {
			if entry.Key == in.Key {
				continue
			}
			kept = append(kept, entry)
		}
		if len(kept) == 0 {
			artifact.Review.Dismissed = nil
		} else {
			artifact.Review.Dismissed = kept
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, actions.ErrNotFound) {
			return nil, errorf(http.StatusNotFound, codeNotFound, "review artifact not found")
		}
		var apiErr *apiError
		if errors.As(err, &apiErr) {
			return nil, apiErr
		}
		return nil, errorf(http.StatusInternalServerError, codeInternal, fmt.Sprintf("failed to update review: %v", err))
	}
	if updated.Review == nil {
		return nil, errorf(http.StatusNotFound, codeNotFound, "review artifact has no findings")
	}
	return &reviewReviewOutput{Body: *updated.Review}, nil
}

// currentReviewArtifact mirrors publishReviewDraft's freshness rule: resolve
// the tracked repo, refresh the head and require a current-head review artifact.
func (s *Server) currentReviewArtifact(ctx context.Context, owner, repo string, number int) (config.Repo, string, *actions.Artifact, error) {
	tracked, ok := s.findRepo(owner, repo)
	if !ok {
		return config.Repo{}, "", nil, errorf(http.StatusBadRequest, codeRepoNotConfigured, "repository is not tracked")
	}
	pr, err := s.prMetadata(ctx, owner, repo, number, true)
	if err != nil {
		return config.Repo{}, "", nil, s.providerError(err)
	}
	if pr.HeadSHA == "" {
		return config.Repo{}, "", nil, errorf(http.StatusBadGateway, codeGitHub, "GitHub did not report the head commit")
	}
	if s.artifacts == nil {
		return config.Repo{}, "", nil, errorf(http.StatusNotFound, codeNotFound, "review artifact not found")
	}
	artifact, found := s.artifacts.Get(tracked.Owner, tracked.Name, number, pr.HeadSHA, "review")
	if !found {
		if _, stale := s.artifacts.Latest(tracked.Owner, tracked.Name, number, "review"); stale {
			return config.Repo{}, "", nil, errorf(http.StatusConflict, codeReviewStale, "This review is from an older commit. Run a new review.")
		}
		return config.Repo{}, "", nil, errorf(http.StatusNotFound, codeNotFound, "review artifact not found")
	}
	if artifact.Review == nil {
		return config.Repo{}, "", nil, errorf(http.StatusNotFound, codeNotFound, "review artifact has no findings")
	}
	return tracked, pr.HeadSHA, artifact, nil
}

// applyDismissalVerdictRule re-applies the verdict rule after removing a
// finding. A dismissed blocking finding stops forcing unsafe, but a model's
// own unsafe verdict is not flipped to safe by dismissal alone.
func applyDismissalVerdictRule(r *review.Review) {
	priorSafe := r.Verdict.SafeToMerge
	priorOverridden := r.Verdict.Overridden
	review.ApplyVerdictRule(r)
	if !priorSafe && !priorOverridden && r.Verdict.SafeToMerge {
		r.Verdict.SafeToMerge = false
		r.Verdict.Overridden = false
	}
}
