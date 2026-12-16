// Package contextstore stores per-PR context entries under ~/.triage/context.
// Entries are independent of the head commit because linked issues and task
// notes stay relevant across pushes.
package contextstore

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	MaxEntries     = 20
	MaxTotalBytes  = 32 << 10
	maxSourceRunes = 40
	maxTitleRunes  = 200
	maxURLChars    = 500
	MaxBodyBytes   = 8 << 10
)

// Entry is one stored context item. IDs are server-assigned C1, C2, ...
type Entry struct {
	ID        string    `json:"id"`
	Source    string    `json:"source"`
	Title     string    `json:"title"`
	URL       string    `json:"url,omitempty"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
}

// Input is the caller-supplied fields for a new entry.
type Input struct {
	Source string
	Title  string
	URL    string
	Body   string
}

// Error is a classified context store failure.
type Error struct {
	Code    string
	Message string
}

const (
	CodeInvalid  = "invalid_input"
	CodeCap      = "context_cap_exceeded"
	CodeNotFound = "context_entry_not_found"
)

func (e *Error) Error() string { return e.Message }

func invalid(format string, args ...any) *Error {
	return &Error{Code: CodeInvalid, Message: fmt.Sprintf(format, args...)}
}

// DefaultDir is ~/.triage/context.
func DefaultDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("contextstore: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "context"), nil
}

// Store is a directory of per-PR JSON files.
type Store struct {
	mu   sync.Mutex
	root string
}

// NewStore returns a store rooted at root.
func NewStore(root string) *Store {
	return &Store{root: root}
}

var segmentPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)

// List returns the ordered entries for one PR. A missing file is an empty list.
func (s *Store) List(owner, repo string, number int) ([]Entry, error) {
	if !validIdentity(owner, repo, number) {
		return nil, invalid("invalid pull request identity")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.read(owner, repo, number)
}

// Add validates and appends one entry, assigning its ID and timestamp.
func (s *Store) Add(owner, repo string, number int, input Input) (Entry, error) {
	if !validIdentity(owner, repo, number) {
		return Entry{}, invalid("invalid pull request identity")
	}
	entry, err := validate(input)
	if err != nil {
		return Entry{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	entries, err := s.read(owner, repo, number)
	if err != nil {
		return Entry{}, err
	}
	if len(entries) >= MaxEntries {
		return Entry{}, &Error{Code: CodeCap, Message: fmt.Sprintf("context is limited to %d entries", MaxEntries)}
	}
	total := len(entry.Body)
	nextID := 1
	for _, existing := range entries {
		total += len(existing.Body)
		if n, ok := idNumber(existing.ID); ok && n >= nextID {
			nextID = n + 1
		}
	}
	if total > MaxTotalBytes {
		return Entry{}, &Error{Code: CodeCap, Message: fmt.Sprintf("context body is limited to %d bytes across entries", MaxTotalBytes)}
	}
	entry.ID = "C" + strconv.Itoa(nextID)
	entry.CreatedAt = time.Now().UTC()
	entries = append(entries, entry)
	if err := s.write(owner, repo, number, entries); err != nil {
		return Entry{}, err
	}
	return entry, nil
}

// Remove deletes one entry by id and returns the remaining list.
func (s *Store) Remove(owner, repo string, number int, id string) ([]Entry, error) {
	if !validIdentity(owner, repo, number) {
		return nil, invalid("invalid pull request identity")
	}
	id = strings.TrimSpace(id)
	if id == "" {
		return nil, invalid("entry id is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	entries, err := s.read(owner, repo, number)
	if err != nil {
		return nil, err
	}
	index := -1
	for i, entry := range entries {
		if entry.ID == id {
			index = i
			break
		}
	}
	if index < 0 {
		return nil, &Error{Code: CodeNotFound, Message: fmt.Sprintf("context entry %s does not exist", id)}
	}
	entries = append(entries[:index], entries[index+1:]...)
	if entries == nil {
		entries = []Entry{}
	}
	if err := s.write(owner, repo, number, entries); err != nil {
		return nil, err
	}
	return entries, nil
}

func validate(input Input) (Entry, error) {
	source := strings.TrimSpace(input.Source)
	if source == "" {
		return Entry{}, invalid("source is required")
	}
	if len([]rune(source)) > maxSourceRunes {
		return Entry{}, invalid("source is limited to %d characters", maxSourceRunes)
	}
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return Entry{}, invalid("title is required")
	}
	if len([]rune(title)) > maxTitleRunes {
		return Entry{}, invalid("title is limited to %d characters", maxTitleRunes)
	}
	link := strings.TrimSpace(input.URL)
	if link != "" {
		if len(link) > maxURLChars {
			return Entry{}, invalid("url is limited to %d characters", maxURLChars)
		}
		parsed, err := url.Parse(link)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
			return Entry{}, invalid("url must be an http or https URL")
		}
	}
	if len(input.Body) > MaxBodyBytes {
		return Entry{}, invalid("body is limited to %d bytes", MaxBodyBytes)
	}
	return Entry{
		Source: source,
		Title:  title,
		URL:    link,
		Body:   input.Body,
	}, nil
}

func idNumber(id string) (int, bool) {
	if !strings.HasPrefix(id, "C") {
		return 0, false
	}
	n, err := strconv.Atoi(strings.TrimPrefix(id, "C"))
	if err != nil || n <= 0 {
		return 0, false
	}
	return n, true
}

func (s *Store) read(owner, repo string, number int) ([]Entry, error) {
	data, err := os.ReadFile(s.path(owner, repo, number))
	if errors.Is(err, os.ErrNotExist) {
		return []Entry{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("contextstore: read: %w", err)
	}
	var entries []Entry
	if err := json.Unmarshal(data, &entries); err != nil {
		return nil, fmt.Errorf("contextstore: decode: %w", err)
	}
	if entries == nil {
		entries = []Entry{}
	}
	return entries, nil
}

func (s *Store) write(owner, repo string, number int, entries []Entry) error {
	data, err := json.Marshal(entries)
	if err != nil {
		return fmt.Errorf("contextstore: encode: %w", err)
	}
	path := s.path(owner, repo, number)
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("contextstore: create directory: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("contextstore: create temp file: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return fmt.Errorf("contextstore: chmod: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("contextstore: write: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("contextstore: write: %w", err)
	}
	if err := os.Rename(name, path); err != nil {
		return fmt.Errorf("contextstore: commit: %w", err)
	}
	return nil
}

func (s *Store) path(owner, repo string, number int) string {
	return filepath.Join(s.root, owner, repo, strconv.Itoa(number)+".json")
}

func validIdentity(owner, repo string, number int) bool {
	return validSegment(owner) && validSegment(repo) && number > 0
}

func validSegment(segment string) bool {
	return segmentPattern.MatchString(segment) && segment != "." && segment != ".."
}
