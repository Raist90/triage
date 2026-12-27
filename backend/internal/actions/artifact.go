// Package actions stores review and explain artifacts produced by the user's
// harness under ~/.triage/artifacts.
package actions

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/Raist90/triage/backend/internal/atomicfile"
	"github.com/Raist90/triage/backend/internal/review"
	"github.com/Raist90/triage/backend/internal/storepath"
)

// Action IDs stored in Artifact.ActionID.
const (
	ActionReview  = "review"
	ActionExplain = "explain"
)

var actionIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)

// ValidActionID reports whether id is safe to use as a path segment.
func ValidActionID(id string) bool {
	return actionIDPattern.MatchString(id)
}

// Usage is the token and cost summary reported by the CLI.
type Usage struct {
	InputTokens  int     `json:"inputTokens"`
	OutputTokens int     `json:"outputTokens"`
	TotalCostUSD float64 `json:"totalCostUsd"`
}

// Artifact is one finished answer for a specific SHA, model and prompt version.
// An explain artifact carries Markdown and a nil Review; a review artifact
// carries the structured Review.
type Artifact struct {
	ActionID      string         `json:"action"`
	Model         string         `json:"model"`
	SHA           string         `json:"sha"`
	PromptVersion string         `json:"promptVersion"`
	CreatedAt     time.Time      `json:"createdAt"`
	Markdown      string         `json:"markdown"`
	Usage         Usage          `json:"usage"`
	Review        *review.Review `json:"review,omitempty"`
	Origin        string         `json:"origin,omitempty" enum:"app,mcp" doc:"Who produced the artifact; empty means an older in-app artifact"`
	Signature     string         `json:"signature,omitempty" doc:"Optional reviewer name supplied through MCP for display"`
}

// Store is a directory of artifact files.
type Store struct {
	// mu serialises Update against Put so a read, mutate, write sequence can
	// never interleave with a runner finishing a job.
	mu   sync.Mutex
	root string
}

// ErrNotFound is returned by Update when the artifact file is missing.
var ErrNotFound = errors.New("actions: artifact not found")

// DefaultDir is ~/.triage/artifacts.
func DefaultDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("actions: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "artifacts"), nil
}

// NewStore returns a store rooted at root.
func NewStore(root string) *Store {
	return &Store{root: root}
}

// Get reads the artifact for exactly this SHA and action.
func (s *Store) Get(owner, repo string, number int, sha, actionID string) (*Artifact, bool) {
	return s.read(owner, repo, number, sha, actionID)
}

func (s *Store) read(owner, repo string, number int, sha, actionID string) (*Artifact, bool) {
	if !storepath.ValidSegment(owner) || !storepath.ValidSegment(repo) || !ValidActionID(actionID) || sha == "" {
		return nil, false
	}
	path := s.path(owner, repo, number, sha, actionID)
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, false
	}
	var artifact Artifact
	if err := json.Unmarshal(data, &artifact); err != nil {
		return nil, false
	}
	review.NormalizeLegacy(artifact.Review)
	return &artifact, true
}

// Latest returns the newest artifact for this PR and action, regardless of SHA.
// Callers compare SHA to decide whether it is stale.
func (s *Store) Latest(owner, repo string, number int, actionID string) (*Artifact, bool) {
	artifacts := s.History(owner, repo, number, actionID)
	if len(artifacts) == 0 {
		return nil, false
	}
	return artifacts[0], true
}

// History returns stored artifacts newest first, skipping unreadable entries.
func (s *Store) History(owner, repo string, number int, actionID string) []*Artifact {
	if !storepath.ValidIdentity(owner, repo, number) || !ValidActionID(actionID) {
		return nil
	}
	prDir := filepath.Join(s.root, owner, repo, fmt.Sprintf("%d", number))
	entries, err := os.ReadDir(prDir)
	if err != nil {
		return nil
	}
	var artifacts []*Artifact
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		candidate, ok := s.Get(owner, repo, number, entry.Name(), actionID)
		if ok {
			artifacts = append(artifacts, candidate)
		}
	}
	sort.SliceStable(artifacts, func(i, j int) bool {
		return artifacts[i].CreatedAt.After(artifacts[j].CreatedAt)
	})
	return artifacts
}

// Resolve picks the current artifact for headSHA when one exists, otherwise
// the latest artifact marked stale relative to a known head. An unknown head
// (empty headSHA) returns the latest artifact without claiming it is stale.
func (s *Store) Resolve(owner, repo string, number int, headSHA, actionID string) (artifact *Artifact, stale bool, found bool) {
	if !ValidActionID(actionID) {
		return nil, false, false
	}
	if headSHA != "" {
		if current, ok := s.Get(owner, repo, number, headSHA, actionID); ok {
			return current, false, true
		}
	}
	latest, ok := s.Latest(owner, repo, number, actionID)
	if !ok {
		return nil, false, false
	}
	return latest, headSHA != "" && latest.SHA != headSHA, true
}

// Put writes an artifact atomically.
func (s *Store) Put(owner, repo string, number int, artifact Artifact) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.write(owner, repo, number, artifact)
}

// Update reads one artifact, applies mutate and writes it back under the store
// lock. It never calls Put while holding the lock. ErrNotFound means the
// artifact disappeared between the caller's check and this call.
func (s *Store) Update(
	owner, repo string,
	number int,
	sha, actionID string,
	mutate func(*Artifact) error,
) (*Artifact, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	artifact, ok := s.read(owner, repo, number, sha, actionID)
	if !ok {
		return nil, ErrNotFound
	}
	if err := mutate(artifact); err != nil {
		return nil, err
	}
	if err := s.write(owner, repo, number, *artifact); err != nil {
		return nil, err
	}
	return artifact, nil
}

// write is the lock-free half of Put, shared with Update.
func (s *Store) write(owner, repo string, number int, artifact Artifact) error {
	if !storepath.ValidSegment(owner) || !storepath.ValidSegment(repo) || !ValidActionID(artifact.ActionID) || artifact.SHA == "" {
		return errors.New("actions: invalid artifact identity")
	}
	data, err := json.Marshal(artifact)
	if err != nil {
		return fmt.Errorf("actions: encode artifact: %w", err)
	}
	path := s.path(owner, repo, number, artifact.SHA, artifact.ActionID)
	if err := atomicfile.WriteFile(path, data); err != nil {
		return fmt.Errorf("actions: write artifact: %w", err)
	}
	return nil
}

// Delete removes one artifact for one SHA and action. A missing file is not an
// error.
func (s *Store) Delete(owner, repo string, number int, sha, actionID string) error {
	if !storepath.ValidSegment(owner) || !storepath.ValidSegment(repo) || !ValidActionID(actionID) || sha == "" {
		return errors.New("actions: invalid artifact identity")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.Remove(s.path(owner, repo, number, sha, actionID)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("actions: delete artifact: %w", err)
	}
	return nil
}

// DeleteAction removes every artifact for one PR and action across all SHAs
// and returns how many files were removed.
func (s *Store) DeleteAction(owner, repo string, number int, actionID string) (int, error) {
	if !storepath.ValidSegment(owner) || !storepath.ValidSegment(repo) || !ValidActionID(actionID) {
		return 0, errors.New("actions: invalid action id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	prDir := filepath.Join(s.root, owner, repo, fmt.Sprintf("%d", number))
	entries, err := os.ReadDir(prDir)
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("actions: read artifact directory: %w", err)
	}
	removed := 0
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		path := filepath.Join(prDir, entry.Name(), actionID+".json")
		if err := os.Remove(path); err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return removed, fmt.Errorf("actions: delete artifact: %w", err)
		}
		removed++
		_ = os.Remove(filepath.Join(prDir, entry.Name()))
	}
	_ = os.Remove(prDir)
	return removed, nil
}

// Clear removes every artifact and reports how many files were removed.
func (s *Store) Clear() (int, error) {
	cleared := 0
	err := filepath.WalkDir(s.root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".json") {
			cleared++
		}
		return nil
	})
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return 0, fmt.Errorf("actions: count artifacts: %w", err)
	}
	if err := os.RemoveAll(s.root); err != nil {
		return cleared, fmt.Errorf("actions: clear artifacts: %w", err)
	}
	return cleared, nil
}

func (s *Store) path(owner, repo string, number int, sha, actionID string) string {
	return filepath.Join(s.root, owner, repo, fmt.Sprintf("%d", number), sha, actionID+".json")
}
