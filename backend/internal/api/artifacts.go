package api

import (
	"context"
	"net/http"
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
	tracked, ok := s.findRepo(in.Owner, in.Repo)
	if !ok {
		return nil, errorf(http.StatusBadRequest, codeRepoNotConfigured, "repository is not tracked")
	}
	if s.artifacts == nil {
		return &artifactOutput{Body: artifactResponse{}}, nil
	}
	sha := ""
	if s.github != nil {
		pr, err := s.prMetadata(ctx, tracked.Owner, tracked.Name, in.Number, in.Refresh)
		if err != nil {
			return nil, s.providerError(err)
		}
		if pr.HeadSHA == "" {
			return nil, errorf(http.StatusBadGateway, codeGitHub, "GitHub did not report the head commit")
		}
		sha = pr.HeadSHA
	}
	if artifact, stale, found := s.artifacts.Resolve(tracked.Owner, tracked.Name, in.Number, sha, in.Kind); found {
		return &artifactOutput{Body: artifactResponse{Artifact: artifact, Stale: stale}}, nil
	}
	return &artifactOutput{Body: artifactResponse{}}, nil
}
