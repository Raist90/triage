// Package dismissstore stores per-PR review finding dismissals under
// ~/.triage/dismissals. Dismissals outlive artifacts and head commits so a
// user's decision survives clearing artifacts and new review runs.
package dismissstore

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Raist90/triage/backend/internal/atomicfile"
	"github.com/Raist90/triage/backend/internal/review"
	"github.com/Raist90/triage/backend/internal/storepath"
)

// ErrNotFound is returned when removing a dismissal key that is not stored.
var ErrNotFound = errors.New("dismissstore: dismissal not found")

// DefaultDir is ~/.triage/dismissals.
func DefaultDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("dismissstore: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "dismissals"), nil
}

// Store is a directory of per-PR JSON files.
type Store struct {
	mu   sync.Mutex
	root string
}

// New returns a store rooted at root.
func NewStore(root string) *Store {
	return &Store{root: root}
}

// List returns the dismissals for one PR in stored order. A missing file is
// an empty list.
func (s *Store) List(owner, repo string, number int) ([]review.DismissedFinding, error) {
	if !storepath.ValidIdentity(owner, repo, number) {
		return nil, fmt.Errorf("dismissstore: invalid pull request identity")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.read(owner, repo, number)
}

// Add stores or refreshes one dismissal by key. The entry is pinned to
// headSHA and any expiration is cleared.
func (s *Store) Add(owner, repo string, number int, headSHA string, entry review.DismissedFinding) (review.DismissedFinding, error) {
	if !storepath.ValidIdentity(owner, repo, number) {
		return review.DismissedFinding{}, fmt.Errorf("dismissstore: invalid pull request identity")
	}
	key := strings.TrimSpace(entry.Key)
	if key == "" {
		return review.DismissedFinding{}, fmt.Errorf("dismissstore: dismissal key is required")
	}
	if strings.TrimSpace(headSHA) == "" {
		return review.DismissedFinding{}, fmt.Errorf("dismissstore: head SHA is required")
	}
	entry.Key = key
	entry.HeadSHA = headSHA
	entry.CheckedHead = headSHA
	entry.InvalidatedHead = ""
	entry.DismissedAt = time.Now().UTC()

	s.mu.Lock()
	defer s.mu.Unlock()
	entries, err := s.read(owner, repo, number)
	if err != nil {
		return review.DismissedFinding{}, err
	}
	replaced := false
	for index := range entries {
		if entries[index].Key == key {
			entries[index] = entry
			replaced = true
			break
		}
	}
	if !replaced {
		entries = append(entries, entry)
	}
	if err := s.write(owner, repo, number, entries); err != nil {
		return review.DismissedFinding{}, err
	}
	return entry, nil
}

// Remove deletes one dismissal by key and returns the remaining list.
func (s *Store) Remove(owner, repo string, number int, key string) ([]review.DismissedFinding, error) {
	if !storepath.ValidIdentity(owner, repo, number) {
		return nil, fmt.Errorf("dismissstore: invalid pull request identity")
	}
	key = strings.TrimSpace(key)
	if key == "" {
		return nil, fmt.Errorf("dismissstore: dismissal key is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	entries, err := s.read(owner, repo, number)
	if err != nil {
		return nil, err
	}
	index := -1
	for i, entry := range entries {
		if entry.Key == key {
			index = i
			break
		}
	}
	if index < 0 {
		return nil, ErrNotFound
	}
	entries = append(entries[:index], entries[index+1:]...)
	if entries == nil {
		entries = []review.DismissedFinding{}
	}
	if err := s.write(owner, repo, number, entries); err != nil {
		return nil, err
	}
	return entries, nil
}

// Update reads the PR's entries, applies fn and persists the result when it
// changed. The callback runs under the store lock.
func (s *Store) Update(owner, repo string, number int, fn func([]review.DismissedFinding) ([]review.DismissedFinding, error)) ([]review.DismissedFinding, error) {
	if !storepath.ValidIdentity(owner, repo, number) {
		return nil, fmt.Errorf("dismissstore: invalid pull request identity")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	entries, err := s.read(owner, repo, number)
	if err != nil {
		return nil, err
	}
	before := append([]review.DismissedFinding(nil), entries...)
	updated, err := fn(entries)
	if err != nil {
		return nil, err
	}
	if updated == nil {
		updated = []review.DismissedFinding{}
	}
	if !slices.Equal(before, updated) {
		if err := s.write(owner, repo, number, updated); err != nil {
			return nil, err
		}
	}
	return updated, nil
}

func (s *Store) read(owner, repo string, number int) ([]review.DismissedFinding, error) {
	data, err := os.ReadFile(s.path(owner, repo, number))
	if errors.Is(err, os.ErrNotExist) {
		return []review.DismissedFinding{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("dismissstore: read: %w", err)
	}
	var entries []review.DismissedFinding
	if err := json.Unmarshal(data, &entries); err != nil {
		return nil, fmt.Errorf("dismissstore: decode: %w", err)
	}
	if entries == nil {
		entries = []review.DismissedFinding{}
	}
	return entries, nil
}

func (s *Store) write(owner, repo string, number int, entries []review.DismissedFinding) error {
	data, err := json.Marshal(entries)
	if err != nil {
		return fmt.Errorf("dismissstore: encode: %w", err)
	}
	if err := atomicfile.WriteFile(s.path(owner, repo, number), data); err != nil {
		return fmt.Errorf("dismissstore: write: %w", err)
	}
	return nil
}

func (s *Store) path(owner, repo string, number int) string {
	return filepath.Join(s.root, owner, repo, strconv.Itoa(number)+".json")
}
