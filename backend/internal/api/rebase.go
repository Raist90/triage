package api

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/Raist90/triage/backend/internal/github"
	"github.com/Raist90/triage/backend/internal/rebase"
	"github.com/Raist90/triage/backend/internal/worktree"
)

type rebaseRunView struct {
	_          struct{}   `nullable:"true"`
	RunID      string     `json:"runID"`
	Repo       string     `json:"repo"`
	Number     int        `json:"number"`
	Branch     string     `json:"branch"`
	BaseBranch string     `json:"baseBranch"`
	HeadSHA    string     `json:"headSHA"`
	SessionID  string     `json:"sessionID,omitempty"`
	Status     string     `json:"status" enum:"running,succeeded,failed,lost"`
	ExitCode   *int       `json:"exitCode,omitempty"`
	StartedAt  time.Time  `json:"startedAt"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
	Log        string     `json:"log,omitempty"`
}

type rebaseOutput struct {
	Body struct {
		Run *rebaseRunView `json:"run"`
	}
}

type rebaseInput struct {
	PRPath
	Body struct {
		HeadSHA string `json:"headSHA" minLength:"1"`
	}
}

func (s *Server) getRebaseRun(_ context.Context, in *PRPath) (*rebaseOutput, error) {
	runsDir, err := s.rebaseRunsDir()
	if err != nil {
		return nil, errorf(500, codeInternal, "Could not resolve the rebase runs directory.")
	}
	out := &rebaseOutput{}
	view, err := rebase.Latest(runsDir, in.Owner, in.Repo, in.Number)
	if err != nil {
		return nil, errorf(500, codeInternal, "Could not read the rebase run.")
	}
	if view != nil {
		out.Body.Run = rebaseView(view)
	}
	return out, nil
}

func canRebase(pr github.PR, name string, in *rebaseInput) bool {
	return pr.Number == in.Number && strings.EqualFold(pr.Repo, name) &&
		strings.EqualFold(pr.HeadRepo, name) && pr.State == "open" &&
		pr.ViewerLogin != "" && strings.EqualFold(pr.ViewerLogin, pr.Author) &&
		pr.Branch != "" && pr.BaseBranch != "" && pr.HeadSHA == in.Body.HeadSHA &&
		(pr.Mergeable == "conflicting" || pr.MergeStateStatus == "dirty")
}

func (s *Server) startRebaseRun(ctx context.Context, in *rebaseInput) (*rebaseOutput, error) {
	runsDir, err := s.rebaseRunsDir()
	if err != nil {
		return nil, errorf(500, codeInternal, "Could not resolve the rebase runs directory.")
	}
	repo, ok := s.findRepo(in.Owner, in.Repo)
	if !ok {
		return nil, errorf(400, codeRepoNotConfigured, "Track this repository first.")
	}
	if valid, _ := worktree.Status(ctx, repo.Path); !valid {
		return nil, errorf(400, codeRepoNotConfigured, "Configure a local Git checkout in repoPaths.")
	}
	if rebase.Active(runsDir, repo.Owner, repo.Name, in.Number) {
		return nil, errorf(409, codeConflict, "A rebase is already running for this pull request.")
	}
	name := repo.Owner + "/" + repo.Name
	pr, err := s.prMetadata(ctx, repo.Owner, repo.Name, in.Number, true)
	if err != nil {
		return nil, s.providerError(err)
	}
	if !canRebase(pr, name, in) {
		return nil, errorf(409, codeConflict, "Refresh the PR. Rebasing requires your open, conflicting PR with both branches in the same repository.")
	}
	view, err := rebase.Start(ctx, rebase.StartInput{
		RunsDir:    runsDir,
		SourcePath: repo.Path,
		Owner:      repo.Owner,
		Repo:       repo.Name,
		Number:     pr.Number,
		Branch:     pr.Branch,
		BaseBranch: pr.BaseBranch,
		HeadSHA:    pr.HeadSHA,
	})
	if err != nil {
		var rebaseErr *rebase.Error
		if errors.As(err, &rebaseErr) {
			switch rebaseErr.Code {
			case rebase.CodeHeadMoved:
				return nil, errorf(409, codeConflict, rebaseErr.Message)
			case rebase.CodeAlreadyRunning:
				return nil, errorf(409, codeConflict, rebaseErr.Message)
			}
		}
		message := "Could not start the rebase."
		if errors.As(err, &rebaseErr) && rebaseErr.Message != "" {
			message = rebaseErr.Message
		}
		return nil, errorf(500, codeInternal, message)
	}
	return &rebaseOutput{Body: struct {
		Run *rebaseRunView `json:"run"`
	}{Run: rebaseView(view)}}, nil
}

func (s *Server) rebaseRunsDir() (string, error) {
	if s.rebaseDir != "" {
		return s.rebaseDir, nil
	}
	if s.rebaseDirErr != nil {
		return "", s.rebaseDirErr
	}
	dir, err := rebase.DefaultRunsDir()
	if err != nil {
		return "", err
	}
	s.rebaseDir = dir
	return dir, nil
}

func rebaseView(view *rebase.View) *rebaseRunView {
	return &rebaseRunView{
		RunID:      view.RunID,
		Repo:       view.Repo,
		Number:     view.Number,
		Branch:     view.Branch,
		BaseBranch: view.BaseBranch,
		HeadSHA:    view.HeadSHA,
		SessionID:  view.SessionID,
		Status:     view.Status,
		ExitCode:   view.ExitCode,
		StartedAt:  view.StartedAt,
		FinishedAt: view.FinishedAt,
		Log:        strings.ToValidUTF8(view.Log, "\uFFFD"),
	}
}
