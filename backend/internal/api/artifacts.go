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
// an empty object when none exists. Review responses also include older artifacts.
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
	if in.Kind == actions.ActionReview {
		history := s.artifacts.History(tracked.Owner, tracked.Name, in.Number, in.Kind)
		if len(history) == 0 {
			return &artifactOutput{}, nil
		}
		selected := 0
		for i, artifact := range history {
			if artifact.SHA == sha {
				selected = i
				break
			}
		}
		artifact := history[selected]
		return &artifactOutput{Body: artifactResponse{
			Artifact: artifact,
			Stale:    sha != "" && artifact.SHA != sha,
			Previous: append(history[:selected], history[selected+1:]...),
		}}, nil
	}
	if artifact, stale, found := s.artifacts.Resolve(tracked.Owner, tracked.Name, in.Number, sha, in.Kind); found {
		return &artifactOutput{Body: artifactResponse{Artifact: artifact, Stale: stale}}, nil
	}
	return &artifactOutput{Body: artifactResponse{}}, nil
}
