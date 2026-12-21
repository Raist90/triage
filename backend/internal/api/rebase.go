package api

import (
	"context"
	"strings"
	"sync"
	"time"

	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/rebase"
	"github.com/Raist90/triage/backend/internal/worktree"
)

type rebaseRun struct {
	Repo            string     `json:"repo"`
	Number          int        `json:"number"`
	Branch          string     `json:"branch"`
	BaseBranch      string     `json:"baseBranch"`
	OriginalHeadSHA string     `json:"originalHeadSHA"`
	HeadSHA         string     `json:"headSHA,omitempty"`
	SessionID       string     `json:"sessionID,omitempty"`
	Status          string     `json:"status" enum:"running,updated,failed,unconfirmed"`
	StartedAt       time.Time  `json:"startedAt"`
	FinishedAt      *time.Time `json:"finishedAt,omitempty"`
	Message         string     `json:"message,omitempty"`
	Log             string     `json:"log,omitempty"`
}

type rebaseState struct {
	launch sync.Mutex
	mu     sync.Mutex
	run    *rebaseRun
}

type rebaseOutput struct {
	Body struct {
		Run *rebaseRun `json:"run,omitempty"`
	}
}
type rebaseInput struct {
	PRPath
	Body struct {
		HeadSHA string `json:"headSHA" minLength:"1"`
	}
}

func rebaseSnapshot(run *rebaseRun) *rebaseOutput {
	out := &rebaseOutput{}
	if run != nil {
		copy := *run
		copy.Log = strings.ToValidUTF8(copy.Log, "�")
		out.Body.Run = &copy
	}
	return out
}

func (s *Server) getRebaseRun(context.Context, *struct{}) (*rebaseOutput, error) {
	s.rebase.mu.Lock()
	defer s.rebase.mu.Unlock()
	return rebaseSnapshot(s.rebase.run), nil
}

func canRebase(pr github.PR, name string, in *rebaseInput) bool {
	return pr.Number == in.Number && strings.EqualFold(pr.Repo, name) &&
		strings.EqualFold(pr.HeadRepo, name) && pr.State == "open" &&
		pr.ViewerLogin != "" && strings.EqualFold(pr.ViewerLogin, pr.Author) &&
		pr.Branch != "" && pr.BaseBranch != "" && pr.HeadSHA == in.Body.HeadSHA &&
		(pr.Mergeable == "conflicting" || pr.MergeStateStatus == "dirty")
}

func (s *Server) startRebaseRun(ctx context.Context, in *rebaseInput) (*rebaseOutput, error) {
	state := &s.rebase
	busy := errorf(409, codeConflict, "A rebase is already running.")
	if !state.launch.TryLock() {
		return nil, busy
	}
	defer state.launch.Unlock()
	state.mu.Lock()
	active := state.run != nil && state.run.Status == "running"
	state.mu.Unlock()
	if active {
		return nil, busy
	}
	repo, ok := s.findRepo(in.Owner, in.Repo)
	if !ok {
		return nil, errorf(400, codeRepoNotConfigured, "Track this repository first.")
	}
	if valid, _ := worktree.Status(ctx, repo.Path); !valid {
		return nil, errorf(400, codeRepoNotConfigured, "Configure a local Git checkout in repoPaths.")
	}
	name := repo.Owner + "/" + repo.Name
	pr, err := s.prMetadata(ctx, repo.Owner, repo.Name, in.Number, true)
	if err != nil {
		return nil, s.providerError(err)
	}
	if !canRebase(pr, name, in) {
		return nil, errorf(409, codeConflict, "Refresh the PR. Rebasing requires your open, conflicting PR with both branches in the same repository.")
	}
	run := &rebaseRun{
		Repo: name, Number: pr.Number, Branch: pr.Branch, BaseBranch: pr.BaseBranch,
		OriginalHeadSHA: pr.HeadSHA, StartedAt: time.Now().UTC(), Status: "running",
	}
	lock, err := rebase.Lock()
	if err != nil {
		return nil, errorf(409, codeConflict, "Could not acquire the rebase lock: "+err.Error())
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	state.run = run
	snapshot := rebaseSnapshot(run)
	go func() {
		defer lock.Close()
		result, err := rebase.Resolve(repo.Path, name, pr.Branch, pr.BaseBranch, pr.HeadSHA, pr.BaseSHA, lock, func(id string) {
			state.mu.Lock()
			defer state.mu.Unlock()
			run.SessionID = id
		}, rebaseLog{state: state, run: run})
		refresh, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		state.mu.Lock()
		run.HeadSHA = result
		state.mu.Unlock()
		s.checkRebaseHead(refresh, run, err)
	}()
	return snapshot, nil
}

type rebaseLog struct {
	state *rebaseState
	run   *rebaseRun
}

func (l rebaseLog) Write(p []byte) (int, error) {
	l.state.mu.Lock()
	defer l.state.mu.Unlock()
	l.run.Log = rebase.AppendLog(l.run.Log, p)
	return len(p), nil
}

func (s *Server) checkRebaseHead(ctx context.Context, run *rebaseRun, runErr error) {
	owner, repo, _ := strings.Cut(run.Repo, "/")
	s.invalidatePR(owner, repo, run.Number)
	pr, err := s.prMetadata(ctx, owner, repo, run.Number, true)
	state := &s.rebase
	state.mu.Lock()
	defer state.mu.Unlock()
	if run.FinishedAt == nil {
		now := time.Now().UTC()
		run.FinishedAt = &now
	}
	if runErr != nil {
		run.Status, run.Message = "failed", "Rebase failed: "+runErr.Error()
		return
	}
	if err == nil && run.HeadSHA != "" && pr.HeadSHA == run.HeadSHA &&
		pr.Branch == run.Branch && strings.EqualFold(pr.HeadRepo, run.Repo) {
		run.Status, run.Message = "updated", "GitHub confirmed the rebased head commit."
		return
	}
	run.Status, run.Message = "unconfirmed", "GitHub has yet to confirm the rebased head commit."
	if err != nil {
		run.Message = "The GitHub refresh failed."
	}

}

func (s *Server) refreshRebaseRun(ctx context.Context, in *PRPath) (*rebaseOutput, error) {
	state := &s.rebase
	state.launch.Lock()
	defer state.launch.Unlock()
	state.mu.Lock()
	run := state.run
	if run == nil || run.Number != in.Number || !strings.EqualFold(run.Repo, in.Owner+"/"+in.Repo) {
		state.mu.Unlock()
		return nil, errorf(404, codeNotFound, "No rebase run for this PR.")
	}
	status := run.Status
	state.mu.Unlock()
	if status == "unconfirmed" {
		s.checkRebaseHead(ctx, run, nil)
	}
	return s.getRebaseRun(ctx, nil)
}
