package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/checkpoint"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/review"
)

type checkpointInput struct {
	PRPath
	Body checkpoint.Revision
}

type checkpointOutput struct{ Body checkpoint.Checkpoint }

type comparisonInput struct {
	PRPath
	From string `query:"from" required:"true" pattern:"^[0-9a-f]{40}$"`
	To   string `query:"to" required:"true" pattern:"^[0-9a-f]{40}$"`
}

type reviewDelta struct {
	From    string         `json:"from"`
	To      string         `json:"to"`
	Reason  string         `json:"reason,omitempty"`
	Diff    *diff.Response `json:"diff,omitempty"`
	Commits int            `json:"commits"`
}

type comparisonOutput struct{ Body reviewDelta }

type checkpointStatus struct {
	Status     string                 `json:"status" enum:"absent,current,superseded,unavailable"`
	Checkpoint *checkpoint.Checkpoint `json:"checkpoint,omitempty"`
}

type ownerSummary struct {
	Progress      checkpointStatus      `json:"progress"`
	CurrentReview *currentReviewSummary `json:"currentReview,omitempty"`
}

type currentReviewSummary struct {
	SafeToMerge bool `json:"safeToMerge"`
	Blocking    int  `json:"blocking"`
}

// artifactState reports where a Triage artifact stands against the PR head.
type artifactState string

const (
	artifactCurrent artifactState = "current"
	artifactStale   artifactState = "stale"
	artifactNone    artifactState = "none"
)

// triageArtifactState reports where a Triage artifact stands against the PR
// head: "current" matches it, "stale" only exists for an older commit, and
// "none" means no artifact is stored.
type triageArtifactState struct {
	Review  string `json:"review" enum:"current,stale,none" doc:"Triage Review artifact against the PR head"`
	Explain string `json:"explain" enum:"current,stale,none" doc:"Explain artifact against the PR head"`
}

type prListResponse struct {
	github.ListResult
	OwnerSummaries  map[string]ownerSummary        `json:"ownerSummaries,omitempty"`
	TriageArtifacts map[string]triageArtifactState `json:"triageArtifacts,omitempty" doc:"Per-PR Triage artifact state, keyed by owner/repo#number"`
}

func revisionFor(pr github.PR) checkpoint.Revision {
	return checkpoint.Revision{HeadSHA: strings.ToLower(pr.HeadSHA), BaseBranch: pr.BaseBranch, BaseSHA: strings.ToLower(pr.BaseSHA)}
}

func keyFor(repo config.Repo, number int, viewer string) checkpoint.Key {
	return checkpoint.Key{Owner: repo.Owner, Repo: repo.Name, Number: number, Viewer: viewer}
}

func (s *Server) checkpointStatus(key checkpoint.Key, pr github.PR) checkpointStatus {
	saved, err := s.checkpoints.Get(key)
	switch {
	case err != nil:
		return checkpointStatus{Status: "unavailable"}
	case saved == nil:
		return checkpointStatus{Status: "absent"}
	case saved.Revision == revisionFor(pr):
		return checkpointStatus{Status: "current", Checkpoint: saved}
	default:
		return checkpointStatus{Status: "superseded", Checkpoint: saved}
	}
}

func (s *Server) ownerSummaries(result github.ListResult) map[string]ownerSummary {
	summaries := make(map[string]ownerSummary, len(result.PRs))
	for _, pr := range result.PRs {
		owner, name, _ := strings.Cut(pr.Repo, "/")
		repo, ok := s.findRepo(owner, name)
		if !ok || result.Viewer.Login == "" || !strings.EqualFold(pr.Author, result.Viewer.Login) {
			continue
		}
		summary := ownerSummary{Progress: s.checkpointStatus(keyFor(repo, pr.Number, result.Viewer.Login), pr)}
		if artifact, state := s.resolveArtifact(repo.Owner, repo.Name, pr.Number, pr.HeadSHA, actions.ActionReview); state == artifactCurrent {
			summary.CurrentReview = &currentReviewSummary{SafeToMerge: artifact.Review.Verdict.SafeToMerge}
			for _, finding := range artifact.Review.Findings {
				if finding.Severity == review.SeverityBlocking {
					summary.CurrentReview.Blocking++
				}
			}
		}
		summaries[strings.ToLower(pr.Repo)+"#"+strconv.Itoa(pr.Number)] = summary
	}
	return summaries
}

func (s *Server) triageArtifacts(result github.ListResult) map[string]triageArtifactState {
	states := make(map[string]triageArtifactState, len(result.PRs))
	for _, pr := range result.PRs {
		owner, name, _ := strings.Cut(pr.Repo, "/")
		repo, ok := s.findRepo(owner, name)
		if !ok {
			continue
		}
		_, reviewState := s.resolveArtifact(repo.Owner, repo.Name, pr.Number, pr.HeadSHA, actions.ActionReview)
		_, explainState := s.resolveArtifact(repo.Owner, repo.Name, pr.Number, pr.HeadSHA, actions.ActionExplain)
		states[strings.ToLower(pr.Repo)+"#"+strconv.Itoa(pr.Number)] = triageArtifactState{
			Review:  string(reviewState),
			Explain: string(explainState),
		}
	}
	return states
}

// resolveArtifact reports where a stored artifact stands against the PR head:
// "current" matches it, "stale" only exists for an older commit, and "none"
// means no usable artifact is stored. A review artifact without a Review body
// counts as absent.
func (s *Server) resolveArtifact(owner, repo string, number int, headSHA, actionID string) (*actions.Artifact, artifactState) {
	if s.artifacts == nil || !checkpoint.ValidSHA(headSHA) {
		return nil, artifactNone
	}
	artifact, stale, found := s.artifacts.Resolve(owner, repo, number, headSHA, actionID)
	if !found || (actionID == actions.ActionReview && artifact.Review == nil) {
		return nil, artifactNone
	}
	if stale {
		return artifact, artifactStale
	}
	return artifact, artifactCurrent
}

func (s *Server) saveCheckpoint(ctx context.Context, in *checkpointInput) (*checkpointOutput, error) {
	repo, ok := s.findRepo(in.Owner, in.Repo)
	if !ok {
		return nil, errorf(http.StatusNotFound, codeRepoNotConfigured, "Track this repository to save a review checkpoint")
	}
	if s.checkpoints == nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "Review checkpoints unavailable")
	}
	unlock := s.checkpoints.Lock(in.Number)
	defer unlock()

	key, err := s.verifyCheckpointRevision(ctx, repo, in)
	if err != nil {
		return nil, err
	}
	revision := in.Body
	previous, err := s.checkpoints.Get(key)
	if err != nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "Review checkpoint could not be read")
	}
	sameRevision := previous != nil && previous.Revision == revision
	saved := checkpoint.Checkpoint{Revision: revision, ReviewedAt: time.Now().UTC()}
	if sameRevision {
		saved = *previous
		if saved.MergeBaseSHA != "" || !checkpoint.ValidSHA(saved.BaseSHA) {
			return &checkpointOutput{Body: saved}, nil
		}
	}
	saved.MergeBaseSHA = s.checkpointMergeBase(ctx, repo, revision)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if sameRevision && saved.MergeBaseSHA == "" {
		return &checkpointOutput{Body: saved}, nil
	}
	if checkpoint.ValidSHA(revision.BaseSHA) {
		latest, err := s.prMetadata(ctx, repo.Owner, repo.Name, in.Number, true)
		if err != nil {
			return nil, s.providerError(err)
		}
		if latest.State != "open" || revisionFor(latest) != revision ||
			!strings.EqualFold(latest.ViewerLogin, key.Viewer) || !strings.EqualFold(latest.Author, key.Viewer) {
			return nil, errorf(http.StatusConflict, codeConflict, "The pull request changed. Review the current revision and try again.")
		}
	}
	if err := s.checkpoints.Put(key, saved); err != nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "Review checkpoint could not be saved")
	}
	return &checkpointOutput{Body: saved}, nil
}

func (s *Server) deleteCheckpoint(ctx context.Context, in *checkpointInput) (*struct{ Body checkpointStatus }, error) {
	repo, ok := s.findRepo(in.Owner, in.Repo)
	if !ok {
		return nil, errorf(http.StatusNotFound, codeRepoNotConfigured, "Track this repository to undo a review checkpoint")
	}
	if s.checkpoints == nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "Review checkpoints unavailable")
	}
	unlock := s.checkpoints.Lock(in.Number)
	defer unlock()

	key, err := s.verifyCheckpointRevision(ctx, repo, in)
	if err != nil {
		return nil, err
	}
	saved, err := s.checkpoints.Get(key)
	if err != nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "Review checkpoint could not be read")
	}
	if saved != nil && saved.Revision != in.Body {
		return nil, errorf(http.StatusConflict, codeConflict, "The review checkpoint changed. Try again.")
	}
	if err := s.checkpoints.Delete(key); err != nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "Review checkpoint could not be removed")
	}
	return &struct{ Body checkpointStatus }{Body: checkpointStatus{Status: "absent"}}, nil
}

func (s *Server) verifyCheckpointRevision(ctx context.Context, repo config.Repo, in *checkpointInput) (checkpoint.Key, error) {
	pr, err := s.prMetadata(ctx, repo.Owner, repo.Name, in.Number, true)
	if err != nil {
		return checkpoint.Key{}, s.providerError(err)
	}
	if pr.ViewerLogin == "" || !strings.EqualFold(pr.ViewerLogin, pr.Author) {
		return checkpoint.Key{}, errorf(http.StatusForbidden, codeUnauthorized, "Only the PR author can change a review checkpoint")
	}
	revision := revisionFor(pr)
	if pr.State != "open" || revision != in.Body {
		return checkpoint.Key{}, errorf(http.StatusConflict, codeConflict, "The pull request changed. Review the current revision and try again.")
	}

	return keyFor(repo, in.Number, pr.ViewerLogin), nil
}

func (s *Server) checkpointMergeBase(ctx context.Context, repo config.Repo, revision checkpoint.Revision) string {
	if checkpoint.ValidSHA(revision.BaseSHA) {
		comparison, err := s.compareSHAs(ctx, repo, revision.BaseSHA, revision.HeadSHA)
		if err == nil && checkpoint.ValidSHA(comparison.MergeBase.SHA) {
			return comparison.MergeBase.SHA
		}
	}
	return ""
}

func (s *Server) compareSHAs(ctx context.Context, repo config.Repo, from, to string) (github.Comparison, error) {
	var result github.Comparison
	vars := struct{ Repo, From, To string }{repo.Owner + "/" + repo.Name, from, to}
	key, err := cache.Key("github", "compare-v1", vars)
	if err != nil {
		return result, err
	}
	entry, fresh := s.cache.Get(key, s.cfg.Cache.REST)
	if entry == nil {
		entry, _ = s.cache.Get(key, 0)
	}
	etag := ""
	if entry != nil && json.Unmarshal(entry.Body, &result) == nil {
		if fresh {
			return result, nil
		}
		etag = entry.ETag
	}
	fetched, etag, unchanged, err := s.github.Compare(ctx, repo.Owner, repo.Name, from, to, etag)
	if err != nil {
		return github.Comparison{}, err
	}
	if !unchanged {
		result = fetched
	}
	body, err := json.Marshal(result)
	if err == nil {
		err = s.cache.Put(key, cache.Entry{Body: body, ETag: etag})
	}
	if err != nil {
		s.logger.Warn("comparison cache write failed", "err", err)
	}
	return result, nil
}

func (s *Server) getReviewDelta(ctx context.Context, in *comparisonInput) (*comparisonOutput, error) {
	repo, ok := s.findRepo(in.Owner, in.Repo)
	if !ok {
		return nil, errorf(http.StatusNotFound, codeRepoNotConfigured, "Repository is not tracked")
	}
	pr, err := s.prMetadata(ctx, repo.Owner, repo.Name, in.Number, false)
	if err != nil {
		return nil, s.providerError(err)
	}
	if pr.ViewerLogin == "" || !strings.EqualFold(pr.ViewerLogin, pr.Author) {
		return nil, errorf(http.StatusForbidden, codeUnauthorized, "Only the PR author can load changes since their review")
	}
	result := &comparisonOutput{Body: reviewDelta{From: in.From, To: in.To}}
	fallback := func(reason string) (*comparisonOutput, error) {
		result.Body.Reason = reason
		return result, nil
	}
	revision := revisionFor(pr)
	saved, err := s.checkpoints.Get(keyFor(repo, in.Number, pr.ViewerLogin))
	if err != nil || saved == nil || saved.HeadSHA != in.From || revision.HeadSHA != in.To || pr.State != "open" {
		return fallback("The review checkpoint or pull request changed.")
	}
	if saved.BaseBranch != revision.BaseBranch || saved.BaseSHA != revision.BaseSHA {
		return fallback("The target branch changed since your review.")
	}
	mergeBase := saved.MergeBaseSHA
	if mergeBase == "" {
		mergeBase = s.checkpointMergeBase(ctx, repo, saved.Revision)
	}
	if mergeBase == "" {
		return fallback("The comparison base could not be verified.")
	}
	base, err := s.compareSHAs(ctx, repo, revision.BaseSHA, revision.HeadSHA)
	if err != nil || base.MergeBase.SHA != mergeBase {
		return fallback("The comparison base changed or could not be verified.")
	}
	comparison, err := s.compareSHAs(ctx, repo, saved.HeadSHA, revision.HeadSHA)
	if err != nil || comparison.Status != "ahead" || comparison.BehindBy != 0 || comparison.AheadBy < 1 || comparison.MergeBase.SHA != saved.HeadSHA {
		return fallback("GitHub could not verify a fast-forward from your checkpoint.")
	}
	files, ok := completeDelta(comparison.Files)
	if !ok {
		return fallback("GitHub did not provide a complete comparison.")
	}

	latest, err := s.prMetadata(ctx, repo.Owner, repo.Name, in.Number, true)
	if err != nil {
		return nil, s.providerError(err)
	}
	if latest.State != "open" || revisionFor(latest) != revision ||
		!strings.EqualFold(latest.ViewerLogin, pr.ViewerLogin) || !strings.EqualFold(latest.Author, pr.ViewerLogin) {
		return nil, errorf(http.StatusConflict, codeConflict, "The pull request changed while loading the comparison.")
	}
	diff.Prioritize(files)
	result.Body.Diff = &diff.Response{
		HeadSHA:     revision.HeadSHA,
		BaseSHA:     revision.BaseSHA,
		BaseBranch:  revision.BaseBranch,
		Files:       files,
		Walkthrough: diff.BuildWalkthrough(files),
	}
	result.Body.Commits = comparison.AheadBy
	return result, nil
}

func completeDelta(input *[]github.ComparedFile) ([]diff.File, bool) {
	if input == nil || len(*input) >= 300 {
		return nil, false
	}
	files := make([]diff.File, 0, len(*input))
	seen := make(map[string]bool, len(*input))
	for _, item := range *input {
		if item.Path == "" || seen[item.Path] {
			return nil, false
		}
		seen[item.Path] = true
		switch item.Status {
		case "added", "removed", "modified":
		case "renamed":
			if item.OldPath == "" {
				return nil, false
			}
		default:
			return nil, false
		}
		hunks := diff.BuildHunksFor(item.Path, item.Patch)
		adds, dels := 0, 0
		for _, hunk := range hunks {
			oldLines, newLines := 0, 0
			for _, line := range hunk.Lines {
				switch line.Kind {
				case "add":
					adds++
					newLines++
				case "del":
					dels++
					oldLines++
				case "context":
					oldLines++
					newLines++
				}
			}
			if oldLines != hunk.OldCount || newLines != hunk.NewCount {
				return nil, false
			}
		}
		if len(hunks) == 0 || adds != item.Additions || dels != item.Deletions {
			return nil, false
		}
		diff.Highlight(item.Path, hunks)
		files = append(files, diff.File{
			Path: item.Path, OldPath: item.OldPath, Status: item.Status, Additions: adds, Deletions: dels,
			Patch: item.Patch, Hunks: hunks, Kinds: diff.Kinds(item.Path),
		})
	}
	return files, true
}
