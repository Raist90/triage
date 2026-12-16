package api

import (
	"context"
	"net/http"

	"github.com/Raist90/triage/backend/internal/actions"
)

type artifactInput struct {
	PRPath
	Kind    string `path:"kind" pattern:"^(review|explain)$" doc:"Artifact kind: review or explain"`
	Refresh bool   `query:"refresh" doc:"Bypass the cached head"`
}

// getArtifact serves GET /pr/{owner}/{repo}/{number}/artifacts/{kind}. It reads
// the current-head artifact, or the latest stale artifact with stale: true, or
// an empty object when none exists. It never consults the action registry.
func (s *Server) getArtifact(ctx context.Context, in *artifactInput) (*artifactOutput, error) {
	if !actions.ValidActionID(in.Kind) || (in.Kind != "review" && in.Kind != "explain") {
		return nil, errorf(http.StatusBadRequest, codeBadRequest, "kind must be review or explain")
	}
	tracked, ok := s.findRepo(in.Owner, in.Repo)
	if !ok {
		return nil, errorf(http.StatusBadRequest, codeRepoNotConfigured, "repository is not tracked")
	}
	if s.artifacts == nil {
		return &artifactOutput{Body: artifactResponse{}}, nil
	}
	sha := ""
	if s.github != nil {
		if pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, in.Number, in.Refresh); err == nil {
			sha = pr.HeadSHA
		}
	}
	if sha != "" {
		if artifact, found := s.artifacts.Get(tracked.Owner, tracked.Name, in.Number, sha, in.Kind); found {
			return &artifactOutput{Body: artifactResponse{Artifact: artifact}}, nil
		}
	}
	if artifact, found := s.artifacts.Latest(tracked.Owner, tracked.Name, in.Number, in.Kind); found {
		return &artifactOutput{Body: artifactResponse{Artifact: artifact, Stale: artifact.SHA != sha}}, nil
	}
	return &artifactOutput{Body: artifactResponse{}}, nil
}
