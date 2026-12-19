// Package checkpoint persists the Viewer’s explicit review progress.
package checkpoint

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Raist90/triage/backend/internal/atomicfile"
	"github.com/Raist90/triage/backend/internal/storepath"
)

var fullSHA = regexp.MustCompile("^[0-9a-f]{40}$")

func ValidSHA(sha string) bool { return fullSHA.MatchString(sha) }

type Revision struct {
	HeadSHA    string `json:"headSHA" pattern:"^[0-9a-f]{40}$"`
	BaseBranch string `json:"baseBranch" minLength:"1"`
	BaseSHA    string `json:"baseSHA" pattern:"^([0-9a-f]{40})?$"`
}

type Checkpoint struct {
	Revision
	MergeBaseSHA string    `json:"mergeBaseSHA,omitempty"`
	ReviewedAt   time.Time `json:"reviewedAt"`
}

type Key struct {
	Owner, Repo, Viewer string
	Number              int
}

type Store struct {
	root  string
	locks [64]sync.Mutex
}

func New(root string) *Store { return &Store{root: root} }

// Lock serializes verification and persistence for a PR with bounded memory.
func (s *Store) Lock(number int) func() {
	mu := &s.locks[uint(number)%uint(len(s.locks))]
	mu.Lock()
	return mu.Unlock
}

func (s *Store) path(key Key) (string, error) {
	if s == nil || !storepath.ValidIdentity(key.Owner, key.Repo, key.Number) || !storepath.ValidSegment(key.Viewer) {
		return "", errors.New("invalid or unavailable checkpoint storage")
	}
	return filepath.Join(s.root, strings.ToLower(key.Viewer), strings.ToLower(key.Owner), strings.ToLower(key.Repo), strconv.Itoa(key.Number)+".json"), nil
}

func (s *Store) Get(key Key) (*Checkpoint, error) {
	path, err := s.path(key)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var saved Checkpoint
	if err := json.Unmarshal(data, &saved); err != nil {
		return nil, err
	}
	if !ValidSHA(saved.HeadSHA) || saved.BaseBranch == "" || saved.ReviewedAt.IsZero() ||
		(saved.BaseSHA != "" && !ValidSHA(saved.BaseSHA)) ||
		(saved.MergeBaseSHA != "" && !ValidSHA(saved.MergeBaseSHA)) {
		return nil, errors.New("invalid checkpoint record")
	}
	return &saved, nil
}

func (s *Store) Put(key Key, value Checkpoint) error {
	path, err := s.path(key)
	if err != nil {
		return err
	}
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return atomicfile.WriteFile(path, data)
}

func (s *Store) Delete(key Key) error {
	path, err := s.path(key)
	if err != nil {
		return err
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
