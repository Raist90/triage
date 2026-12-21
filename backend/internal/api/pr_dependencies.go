package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/mcp"
	"github.com/Raist90/triage/backend/internal/prdependencies"
)

// maxDependencyLookups bounds metadata reads for missing upstream PRs in one
// answer. Same-refresh rows satisfy open targets without a provider call, and
// repeated upstream keys share one lookup.
const maxDependencyLookups = 20

const (
	dependencyOpen    = "open"
	dependencyMerged  = "merged"
	dependencyClosed  = "closed"
	dependencyUnknown = "unknown"
)

// PRDependency is the detail view of one direct upstream link.
type PRDependency struct {
	Repo      string `json:"repo"`
	Number    int    `json:"number"`
	State     string `json:"state" enum:"open,merged,closed,unknown" doc:"Resolved upstream state"`
	Rationale string `json:"rationale,omitempty"`
	Source    string `json:"source,omitempty"`
}

// PRListDependency is the compact link joined into a list response.
type PRListDependency struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
	State  string `json:"state" enum:"open,merged,closed,unknown" doc:"Resolved upstream state"`
}

type dependencyListResponse struct {
	Dependencies []PRDependency `json:"dependencies"`
}

type prDependenciesInput struct {
	PRPath
	Refresh bool `query:"refresh" doc:"Bypass cached metadata for missing upstreams"`
}

type addDependencyRequest struct {
	Repo      string `json:"repo" doc:"Tracked upstream owner/name"`
	Number    int    `json:"number" minimum:"1" doc:"Upstream pull request number"`
	Rationale string `json:"rationale,omitempty" doc:"Short merge-order reason"`
	Source    string `json:"source,omitempty" doc:"Optional origin label"`
}

type addPRDependencyInput struct {
	PRPath
	Body addDependencyRequest
}

type targetPRPath struct {
	PRPath
	TargetOwner  string `path:"targetOwner" pattern:"^[A-Za-z0-9_.-]+$" doc:"Upstream repository owner"`
	TargetRepo   string `path:"targetRepo" pattern:"^[A-Za-z0-9_.-]+$" doc:"Upstream repository name"`
	TargetNumber int    `path:"targetNumber" minimum:"1" doc:"Upstream pull request number"`
}

// trackedPR validates a path PR against the tracked repository list and returns
// the canonical config identity.
func (s *Server) trackedPR(owner, repo string, number int) (config.Repo, error) {
	tracked, err := s.trackedRepo(owner + "/" + repo)
	if err != nil {
		return config.Repo{}, dependencyAPIError(err)
	}
	if err := s.requireNumber(number); err != nil {
		return config.Repo{}, dependencyAPIError(err)
	}
	return tracked, nil
}

func dependencyAPIError(err error) error {
	var mcpErr *mcp.Error
	if errors.As(err, &mcpErr) {
		status := http.StatusBadRequest
		code := codeBadRequest
		if mcpErr.Code == "repo_not_tracked" {
			status = http.StatusNotFound
			code = codeRepoNotConfigured
		}
		return errorf(status, code, mcpErr.Message)
	}
	return sProviderErrorFallback(err)
}

func sProviderErrorFallback(err error) error {
	if apiErr, ok := err.(*apiError); ok {
		return apiErr
	}
	return errorf(http.StatusInternalServerError, codeInternal, "dependency store failed")
}

func dependencyStoreError(err error) error {
	var storeErr *prdependencies.Error
	if errors.As(err, &storeErr) {
		switch storeErr.Code {
		case prdependencies.CodeInvalid:
			return errorf(http.StatusBadRequest, codeBadRequest, storeErr.Message)
		case prdependencies.CodeCap:
			return errorf(http.StatusBadRequest, storeErr.Code, storeErr.Message)
		case prdependencies.CodeCycle:
			return errorf(http.StatusConflict, storeErr.Code, storeErr.Message)
		case prdependencies.CodeNotFound:
			return errorf(http.StatusNotFound, codeNotFound, storeErr.Message)
		}
	}
	return errorf(http.StatusInternalServerError, codeInternal, "Dependency store failed")
}

// dependencyResolver resolves upstream states from same-refresh list rows
// first, then from cached PR metadata, deduplicating and bounding provider
// lookups for one answer.
type dependencyResolver struct {
	server  *Server
	ctx     context.Context
	refresh bool
	rows    map[string]github.PR
	states  map[string]string
	lookups int
}

func newDependencyResolver(server *Server, ctx context.Context, rows []github.PR, refresh bool) *dependencyResolver {
	byKey := make(map[string]github.PR, len(rows))
	for _, pr := range rows {
		byKey[strings.ToLower(pr.Repo)+"#"+strconv.Itoa(pr.Number)] = pr
	}
	return &dependencyResolver{
		server:  server,
		ctx:     ctx,
		refresh: refresh,
		rows:    byKey,
		states:  make(map[string]string),
	}
}

func dependencyKey(owner, repo string, number int) string {
	return strings.ToLower(owner+"/"+repo) + "#" + strconv.Itoa(number)
}

func stateFromPR(pr github.PR) string {
	switch strings.ToLower(pr.State) {
	case "open":
		return dependencyOpen
	case "merged":
		return dependencyMerged
	case "closed":
		return dependencyClosed
	default:
		return dependencyUnknown
	}
}

func (r *dependencyResolver) stateFor(ref prdependencies.Ref) string {
	key := dependencyKey(ref.Owner, ref.Repo, ref.Number)
	if state, ok := r.states[key]; ok {
		return state
	}
	state := dependencyUnknown
	if row, ok := r.rows[key]; ok {
		state = stateFromPR(row)
	} else if tracked, ok := r.server.findRepo(ref.Owner, ref.Repo); ok && r.server.github != nil && r.lookups < maxDependencyLookups {
		r.lookups++
		pr, err := r.server.prMetadata(r.ctx, tracked.Owner, tracked.Name, ref.Number, r.refresh)
		if err == nil {
			state = stateFromPR(pr)
		} else {
			r.server.logger.Debug("dependency metadata unavailable", "repo", tracked.Owner+"/"+tracked.Name, "number", ref.Number, "err", err)
		}
	}
	r.states[key] = state
	return state
}

func (s *Server) displayRepo(owner, repo string) string {
	if tracked, ok := s.findRepo(owner, repo); ok {
		return tracked.Owner + "/" + tracked.Name
	}
	return strings.ToLower(owner) + "/" + strings.ToLower(repo)
}

func (s *Server) dependencyViews(ctx context.Context, owner, repo string, number int, rows []github.PR, refresh bool) ([]PRDependency, error) {
	views := []PRDependency{}
	if s.dependencies == nil {
		return views, nil
	}
	edges, err := s.dependencies.List(owner, repo, number)
	if err != nil {
		return nil, err
	}
	resolver := newDependencyResolver(s, ctx, rows, refresh)
	for _, edge := range edges {
		views = append(views, PRDependency{
			Repo:      s.displayRepo(edge.Upstream.Owner, edge.Upstream.Repo),
			Number:    edge.Upstream.Number,
			State:     resolver.stateFor(edge.Upstream),
			Rationale: edge.Rationale,
			Source:    edge.Source,
		})
	}
	return views, nil
}

// listDependencies joins compact direct links into one list answer, keyed by
// normalized downstream repo#number. Unavailable metadata leaves a link
// unknown instead of failing the list.
func (s *Server) listDependencies(ctx context.Context, result github.ListResult, refresh bool) map[string][]PRListDependency {
	if s.dependencies == nil || len(result.PRs) == 0 {
		return nil
	}
	edges, err := s.dependencies.All()
	if err != nil {
		s.logger.Warn("dependency read failed", "err", err)
		return nil
	}
	if len(edges) == 0 {
		return nil
	}
	resolver := newDependencyResolver(s, ctx, result.PRs, refresh)
	byDownstream := make(map[string][]PRListDependency)
	for _, edge := range edges {
		downKey := dependencyKey(edge.Downstream.Owner, edge.Downstream.Repo, edge.Downstream.Number)
		byDownstream[downKey] = append(byDownstream[downKey], PRListDependency{
			Repo:   s.displayRepo(edge.Upstream.Owner, edge.Upstream.Repo),
			Number: edge.Upstream.Number,
			State:  resolver.stateFor(edge.Upstream),
		})
	}
	out := make(map[string][]PRListDependency)
	for _, pr := range result.PRs {
		key := strings.ToLower(pr.Repo) + "#" + strconv.Itoa(pr.Number)
		if deps := byDownstream[key]; len(deps) > 0 {
			out[key] = deps
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// getPRDependencies serves GET /pr/{owner}/{repo}/{number}/dependencies.
func (s *Server) getPRDependencies(ctx context.Context, in *prDependenciesInput) (*dependencyOutput, error) {
	tracked, err := s.trackedPR(in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, err
	}
	views, err := s.dependencyViews(ctx, tracked.Owner, tracked.Name, in.Number, nil, in.Refresh)
	if err != nil {
		return nil, dependencyStoreError(err)
	}
	return &dependencyOutput{Body: dependencyListResponse{Dependencies: views}}, nil
}

// addPRDependency serves POST /pr/{owner}/{repo}/{number}/dependencies and
// confirms both endpoints through the cached PR metadata loader first.
func (s *Server) addPRDependency(ctx context.Context, in *addPRDependencyInput) (*dependencyOutput, error) {
	down, err := s.trackedPR(in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, err
	}
	up, err := s.trackedRepo(in.Body.Repo)
	if err != nil {
		return nil, dependencyAPIError(err)
	}
	if err := s.requireNumber(in.Body.Number); err != nil {
		return nil, dependencyAPIError(err)
	}
	if s.dependencies == nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "Dependency store unavailable")
	}
	if s.github == nil {
		return nil, errorf(http.StatusBadGateway, codeGitHub, "GitHub is not configured")
	}
	if _, err := s.prMetadata(ctx, down.Owner, down.Name, in.Number, false); err != nil {
		return nil, s.providerError(err)
	}
	if _, err := s.prMetadata(ctx, up.Owner, up.Name, in.Body.Number, false); err != nil {
		return nil, s.providerError(err)
	}
	_, _, err = s.dependencies.Add(
		prdependencies.Ref{Owner: down.Owner, Repo: down.Name, Number: in.Number},
		prdependencies.Ref{Owner: up.Owner, Repo: up.Name, Number: in.Body.Number},
		prdependencies.Input{Rationale: in.Body.Rationale, Source: in.Body.Source},
	)
	if err != nil {
		return nil, dependencyStoreError(err)
	}
	views, err := s.dependencyViews(ctx, down.Owner, down.Name, in.Number, nil, false)
	if err != nil {
		return nil, dependencyStoreError(err)
	}
	return &dependencyOutput{Body: dependencyListResponse{Dependencies: views}}, nil
}

// deletePRDependency serves DELETE /pr/{owner}/{repo}/{number}/dependencies/
// {targetOwner}/{targetRepo}/{targetNumber}. The upstream repo may have been
// removed from settings; its stored link must still be removable.
func (s *Server) deletePRDependency(ctx context.Context, in *targetPRPath) (*dependencyOutput, error) {
	down, err := s.trackedPR(in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, err
	}
	if err := s.requireNumber(in.TargetNumber); err != nil {
		return nil, dependencyAPIError(err)
	}
	if s.dependencies == nil {
		return nil, errorf(http.StatusInternalServerError, codeInternal, "Dependency store unavailable")
	}
	err = s.dependencies.Remove(
		prdependencies.Ref{Owner: down.Owner, Repo: down.Name, Number: in.Number},
		prdependencies.Ref{Owner: in.TargetOwner, Repo: in.TargetRepo, Number: in.TargetNumber},
	)
	if err != nil {
		return nil, dependencyStoreError(err)
	}
	views, err := s.dependencyViews(ctx, down.Owner, down.Name, in.Number, nil, false)
	if err != nil {
		return nil, dependencyStoreError(err)
	}
	return &dependencyOutput{Body: dependencyListResponse{Dependencies: views}}, nil
}
