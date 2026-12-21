// Package prdependencies stores local directed links between a downstream PR
// and an upstream PR that must land first. Links live outside the provider
// cache because they are owner-authored merge order, not GitHub state.
package prdependencies

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/Raist90/triage/backend/internal/atomicfile"
	"github.com/Raist90/triage/backend/internal/storepath"
)

const (
	// MaxPerPR bounds how many direct upstream links one downstream PR can
	// carry. The store rejects the link instead of silently trimming it.
	MaxPerPR = 20
	// MaxRationaleRunes caps the optional display rationale.
	MaxRationaleRunes = 240
	// MaxSourceRunes caps the optional source label.
	MaxSourceRunes = 40
)

// Ref is a tracked repository and positive pull request number. Methods store
// the normalized lowercase form so owner inputs and GitHub casing share a key.
type Ref struct {
	Owner  string `json:"owner"`
	Repo   string `json:"repo"`
	Number int    `json:"number"`
}

// Edge points from a downstream PR to an upstream PR that must land first.
type Edge struct {
	Downstream Ref       `json:"downstream"`
	Upstream   Ref       `json:"upstream"`
	Rationale  string    `json:"rationale,omitempty"`
	Source     string    `json:"source,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
}

// Input is the caller-supplied fields for a new edge.
type Input struct {
	Rationale string
	Source    string
}

// Error is a classified dependency store failure.
type Error struct {
	Code    string
	Message string
}

const (
	CodeInvalid  = "invalid_input"
	CodeCap      = "dependency_cap_exceeded"
	CodeCycle    = "dependency_cycle"
	CodeNotFound = "dependency_not_found"
)

func (e *Error) Error() string { return e.Message }

func invalid(format string, args ...any) *Error {
	return &Error{Code: CodeInvalid, Message: fmt.Sprintf(format, args...)}
}

// DefaultDir is ~/.triage/prdependencies.
func DefaultDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("prdependencies: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "prdependencies"), nil
}

// Store is one JSON file protected by a single lock. Keeping the whole graph in
// one file lets cycle checks and writes serialize under the same lock.
type Store struct {
	mu   sync.Mutex
	root string
}

type file struct {
	Edges []Edge `json:"edges"`
}

// NewStore returns a store rooted at root.
func NewStore(root string) *Store {
	return &Store{root: root}
}

// List returns the direct upstream edges for one downstream PR in insertion
// order.
func (s *Store) List(owner, repo string, number int) ([]Edge, error) {
	down, err := normalizeRef(Ref{Owner: owner, Repo: repo, Number: number})
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	edges, err := s.read()
	if err != nil {
		return nil, err
	}
	out := make([]Edge, 0)
	for _, edge := range edges {
		if sameRef(edge.Downstream, down) {
			out = append(out, edge)
		}
	}
	return out, nil
}

// All returns every stored edge. Callers must treat the slice as read-only.
func (s *Store) All() ([]Edge, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.read()
}

// Add records one directed edge, deduplicating repeated additions. Cycle and
// cap checks happen under the same lock as the write.
func (s *Store) Add(downstream, upstream Ref, input Input) (Edge, bool, error) {
	down, err := normalizeRef(downstream)
	if err != nil {
		return Edge{}, false, err
	}
	up, err := normalizeRef(upstream)
	if err != nil {
		return Edge{}, false, err
	}
	rationale, source, err := validateInput(input)
	if err != nil {
		return Edge{}, false, err
	}
	if sameRef(down, up) {
		return Edge{}, false, &Error{Code: CodeCycle, Message: "a pull request cannot depend on itself"}
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	edges, err := s.read()
	if err != nil {
		return Edge{}, false, err
	}
	for _, edge := range edges {
		if sameRef(edge.Downstream, down) && sameRef(edge.Upstream, up) {
			return edge, false, nil
		}
	}

	count := 0
	for _, edge := range edges {
		if sameRef(edge.Downstream, down) {
			count++
		}
	}
	if count >= MaxPerPR {
		return Edge{}, false, &Error{
			Code:    CodeCap,
			Message: fmt.Sprintf("a pull request can depend on at most %d pull requests", MaxPerPR),
		}
	}
	if reaches(edges, up, down) {
		return Edge{}, false, &Error{
			Code:    CodeCycle,
			Message: "the dependency would create a cycle",
		}
	}

	edge := Edge{
		Downstream: down,
		Upstream:   up,
		Rationale:  rationale,
		Source:     source,
		CreatedAt:  time.Now().UTC(),
	}
	edges = append(edges, edge)
	if err := s.write(edges); err != nil {
		return Edge{}, false, err
	}
	return edge, true, nil
}

// Remove deletes one directed edge by its exact endpoints.
func (s *Store) Remove(downstream, upstream Ref) error {
	down, err := normalizeRef(downstream)
	if err != nil {
		return err
	}
	up, err := normalizeRef(upstream)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	edges, err := s.read()
	if err != nil {
		return err
	}
	index := -1
	for i, edge := range edges {
		if sameRef(edge.Downstream, down) && sameRef(edge.Upstream, up) {
			index = i
			break
		}
	}
	if index < 0 {
		return &Error{
			Code:    CodeNotFound,
			Message: fmt.Sprintf("%s/%s#%d does not depend on %s/%s#%d", down.Owner, down.Repo, down.Number, up.Owner, up.Repo, up.Number),
		}
	}
	edges = append(edges[:index], edges[index+1:]...)
	if edges == nil {
		edges = []Edge{}
	}
	return s.write(edges)
}

func normalizeRef(ref Ref) (Ref, error) {
	owner := strings.ToLower(strings.TrimSpace(ref.Owner))
	repo := strings.ToLower(strings.TrimSpace(ref.Repo))
	if !storepath.ValidIdentity(owner, repo, ref.Number) {
		return Ref{}, invalid("invalid pull request identity")
	}
	return Ref{Owner: owner, Repo: repo, Number: ref.Number}, nil
}

func sameRef(a, b Ref) bool {
	return a.Number == b.Number && a.Owner == b.Owner && a.Repo == b.Repo
}

func validateInput(input Input) (string, string, error) {
	rationale := strings.TrimSpace(input.Rationale)
	if len([]rune(rationale)) > MaxRationaleRunes {
		return "", "", invalid("rationale is limited to %d characters", MaxRationaleRunes)
	}
	source := strings.TrimSpace(input.Source)
	if len([]rune(source)) > MaxSourceRunes {
		return "", "", invalid("source is limited to %d characters", MaxSourceRunes)
	}
	return rationale, source, nil
}

// reaches reports whether target is reachable from start when following
// downstream -> upstream links. Adding downstream -> upstream is a cycle when
// upstream already reaches downstream.
func reaches(edges []Edge, start, target Ref) bool {
	seen := map[Ref]bool{start: true}
	queue := []Ref{start}
	for len(queue) > 0 {
		current := queue[0]
		queue = queue[1:]
		for _, edge := range edges {
			if !sameRef(edge.Downstream, current) {
				continue
			}
			if sameRef(edge.Upstream, target) {
				return true
			}
			if !seen[edge.Upstream] {
				seen[edge.Upstream] = true
				queue = append(queue, edge.Upstream)
			}
		}
	}
	return false
}

func (s *Store) path() string {
	return filepath.Join(s.root, "dependencies.json")
}

func (s *Store) read() ([]Edge, error) {
	data, err := os.ReadFile(s.path())
	if errors.Is(err, os.ErrNotExist) {
		return []Edge{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("prdependencies: read: %w", err)
	}
	var stored file
	if err := json.Unmarshal(data, &stored); err != nil {
		return nil, fmt.Errorf("prdependencies: decode: %w", err)
	}
	if stored.Edges == nil {
		stored.Edges = []Edge{}
	}
	return stored.Edges, nil
}

func (s *Store) write(edges []Edge) error {
	data, err := json.Marshal(file{Edges: edges})
	if err != nil {
		return fmt.Errorf("prdependencies: encode: %w", err)
	}
	if err := atomicfile.WriteFile(s.path(), data); err != nil {
		return fmt.Errorf("prdependencies: write: %w", err)
	}
	return nil
}
