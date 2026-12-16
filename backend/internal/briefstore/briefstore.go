// Package briefstore writes and reads Triage-owned review brief files under
// ~/.triage/briefs. Brief files hold untrusted repository data; callers must
// never build a path from model-supplied text.
package briefstore

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	// MaxReadBytes caps one read_brief response.
	MaxReadBytes = 16 << 10
	// DefaultReadLines is the default read_brief line window.
	DefaultReadLines = 120
	// MaxReadLines caps one read_brief line window.
	MaxReadLines = 240

	manifestName = "manifest.json"
	dirMode      = 0o700
	fileMode     = 0o600
)

// Error is a classified brief store failure with an MCP-compatible code.
type Error struct {
	Code    string
	Message string
}

const (
	CodeInvalid  = "invalid_input"
	CodeNotFound = "not_found"
)

func (e *Error) Error() string { return e.Message }

func invalid(format string, args ...any) *Error {
	return &Error{Code: CodeInvalid, Message: fmt.Sprintf(format, args...)}
}

func notFound(format string, args ...any) *Error {
	return &Error{Code: CodeNotFound, Message: fmt.Sprintf(format, args...)}
}

// File is one section written into a brief directory.
type File struct {
	Name      string
	Filename  string
	Body      string
	Truncated bool
	Omitted   []string
}

// Section describes one stored brief section in the manifest returned by
// start_review.
type Section struct {
	Name      string
	Path      string
	Bytes     int
	Truncated bool
	Omitted   []string
	Lines     int
}

type storedManifest struct {
	SHA      string          `json:"sha"`
	Sections []storedSection `json:"sections"`
}

type storedSection struct {
	Name      string   `json:"name"`
	File      string   `json:"file"`
	Bytes     int      `json:"bytes"`
	Truncated bool     `json:"truncated"`
	Omitted   []string `json:"omitted,omitempty"`
	Lines     int      `json:"lines"`
}

// ReadResult is one bounded slice of a brief section. Offset and NextOffset
// are byte offsets; pass NextOffset as the next offset to resume, including
// inside a line that was cut by the byte cap.
type ReadResult struct {
	Section       string `json:"section"`
	Path          string `json:"path"`
	Offset        int    `json:"offset"`
	NextOffset    int    `json:"nextOffset"`
	Limit         int    `json:"limit"`
	TotalLines    int    `json:"totalLines"`
	ReturnedLines int    `json:"returnedLines"`
	Text          string `json:"text"`
	Bytes         int    `json:"bytes"`
	More          bool   `json:"more"`
}

// Store is a directory of per-PR, per-head brief files.
type Store struct {
	mu   sync.Mutex
	root string
}

// DefaultDir is ~/.triage/briefs.
func DefaultDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("briefstore: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "briefs"), nil
}

// New returns a store rooted at root.
func New(root string) *Store {
	return &Store{root: root}
}

var (
	segmentPattern  = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)
	shaPattern      = regexp.MustCompile(`^[0-9a-fA-F]{7,64}$`)
	filenamePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)
	namePattern     = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)
)

func validIdentity(owner, repo string, number int) bool {
	return validSegment(owner) && validSegment(repo) && number > 0
}

func validSegment(segment string) bool {
	return segmentPattern.MatchString(segment) && segment != "." && segment != ".."
}

// Write replaces the PR's brief directory with files for sha and removes any
// directory for an older head. It returns the brief directory and the manifest
// sections.
func (s *Store) Write(owner, repo string, number int, sha string, files []File) (string, []Section, error) {
	if !validIdentity(owner, repo, number) {
		return "", nil, invalid("invalid pull request identity")
	}
	if !shaPattern.MatchString(sha) {
		return "", nil, invalid("invalid head commit")
	}
	seenNames := map[string]bool{}
	seenFiles := map[string]bool{}
	for _, file := range files {
		if !namePattern.MatchString(file.Name) {
			return "", nil, invalid("invalid section name %q", file.Name)
		}
		if !filenamePattern.MatchString(file.Filename) || file.Filename == "." || file.Filename == ".." {
			return "", nil, invalid("invalid section filename %q", file.Filename)
		}
		if seenNames[file.Name] || seenFiles[file.Filename] {
			return "", nil, invalid("duplicate section %q", file.Name)
		}
		seenNames[file.Name] = true
		seenFiles[file.Filename] = true
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	prDir := s.prDir(owner, repo, number)
	dir := filepath.Join(prDir, sha)
	if !s.owns(prDir) || !s.owns(dir) {
		return "", nil, invalid("brief path is outside the store root")
	}
	if err := os.MkdirAll(dir, dirMode); err != nil {
		return "", nil, fmt.Errorf("briefstore: create brief directory: %w", err)
	}
	if err := os.Chmod(dir, dirMode); err != nil {
		return "", nil, fmt.Errorf("briefstore: chmod brief directory: %w", err)
	}

	manifest := storedManifest{SHA: sha, Sections: make([]storedSection, 0, len(files))}
	for _, file := range files {
		path := filepath.Join(dir, file.Filename)
		if err := writeAtomic(path, []byte(file.Body)); err != nil {
			return "", nil, err
		}
		manifest.Sections = append(manifest.Sections, storedSection{
			Name:      file.Name,
			File:      file.Filename,
			Bytes:     len(file.Body),
			Truncated: file.Truncated,
			Omitted:   file.Omitted,
			Lines:     lineCount(file.Body),
		})
	}
	data, err := json.Marshal(manifest)
	if err != nil {
		return "", nil, fmt.Errorf("briefstore: encode manifest: %w", err)
	}
	if err := writeAtomic(filepath.Join(dir, manifestName), data); err != nil {
		return "", nil, err
	}

	// The current head replaces any older head directory for this PR.
	if entries, err := os.ReadDir(prDir); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() || entry.Name() == sha {
				continue
			}
			old := filepath.Join(prDir, entry.Name())
			if !s.owns(old) {
				continue
			}
			_ = os.RemoveAll(old)
		}
	}

	sections := make([]Section, 0, len(manifest.Sections))
	for _, sec := range manifest.Sections {
		sections = append(sections, Section{
			Name:      sec.Name,
			Path:      filepath.Join(dir, sec.File),
			Bytes:     sec.Bytes,
			Truncated: sec.Truncated,
			Omitted:   sec.Omitted,
			Lines:     sec.Lines,
		})
	}
	return dir, sections, nil
}

// ReadSection returns a bounded line slice of one section from the stored
// manifest, starting at the given byte offset. The section name is looked up
// in the manifest; no model path ever reaches the filesystem.
func (s *Store) ReadSection(owner, repo string, number int, section string, offset, limit int) (ReadResult, error) {
	if !validIdentity(owner, repo, number) {
		return ReadResult{}, invalid("invalid pull request identity")
	}
	section = strings.TrimSpace(section)
	if section == "" {
		return ReadResult{}, invalid("section is required")
	}
	if offset < 0 {
		return ReadResult{}, invalid("offset must be zero or greater")
	}
	if limit <= 0 || limit > MaxReadLines {
		return ReadResult{}, invalid("limit must be between 1 and %d", MaxReadLines)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	dir, manifest, err := s.activeManifest(owner, repo, number)
	if err != nil {
		return ReadResult{}, err
	}
	var found *storedSection
	for index := range manifest.Sections {
		if manifest.Sections[index].Name == section {
			found = &manifest.Sections[index]
			break
		}
	}
	if found == nil {
		return ReadResult{}, invalid("unknown brief section %q", section)
	}
	if !filenamePattern.MatchString(found.File) || !s.owns(dir) {
		return ReadResult{}, notFound("brief section %q is unavailable", section)
	}
	path := filepath.Join(dir, found.File)
	if !s.owns(path) {
		return ReadResult{}, notFound("brief section %q is unavailable", section)
	}
	body, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return ReadResult{}, notFound("brief section %q is unavailable", section)
	}
	if err != nil {
		return ReadResult{}, fmt.Errorf("briefstore: read section: %w", err)
	}

	textBody := string(body)
	if offset > len(textBody) {
		return ReadResult{}, invalid("offset must not exceed the section byte length %d", len(textBody))
	}
	total := lineCount(textBody)

	pos := offset
	if pos < len(textBody) && !utf8.RuneStart(textBody[pos]) {
		for pos < len(textBody) && !utf8.RuneStart(textBody[pos]) {
			pos++
		}
		offset = pos
	}

	var out strings.Builder
	returned := 0
	more := false
	for pos < len(textBody) {
		if returned >= limit {
			more = true
			break
		}
		end := strings.IndexByte(textBody[pos:], '\n')
		if end < 0 {
			end = len(textBody)
		} else {
			end += pos
		}
		sep := 0
		if returned > 0 {
			sep = 1
		}
		remaining := MaxReadBytes - out.Len()
		if remaining <= sep {
			more = true
			break
		}
		available := remaining - sep
		if end-pos > available {
			cut := pos + available
			for cut > pos && !utf8.RuneStart(textBody[cut]) {
				cut--
			}
			if cut == pos {
				more = true
				break
			}
			if sep == 1 {
				out.WriteByte('\n')
			}
			out.WriteString(textBody[pos:cut])
			returned++
			pos = cut
			more = true
			break
		}
		if sep == 1 {
			out.WriteByte('\n')
		}
		out.WriteString(textBody[pos:end])
		returned++
		if end < len(textBody) {
			pos = end + 1
		} else {
			pos = end
		}
	}
	text := out.String()
	return ReadResult{
		Section:       section,
		Path:          filepath.Join(dir, found.File),
		Offset:        offset,
		NextOffset:    pos,
		Limit:         limit,
		TotalLines:    total,
		ReturnedLines: returned,
		Text:          text,
		Bytes:         len(text),
		More:          more,
	}, nil
}

// RemovePR removes the whole brief directory for one pull request.
func (s *Store) RemovePR(owner, repo string, number int) error {
	if !validIdentity(owner, repo, number) {
		return invalid("invalid pull request identity")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	prDir := s.prDir(owner, repo, number)
	if !s.owns(prDir) {
		return invalid("brief path is outside the store root")
	}
	if err := os.RemoveAll(prDir); err != nil {
		return fmt.Errorf("briefstore: remove brief: %w", err)
	}
	_ = os.Remove(filepath.Dir(prDir))
	_ = os.Remove(filepath.Dir(filepath.Dir(prDir)))
	return nil
}

// Clear removes every brief directory and returns how many briefs were removed.
func (s *Store) Clear() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	removed := 0
	err := filepath.WalkDir(s.root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			return err
		}
		if !entry.IsDir() && entry.Name() == manifestName {
			removed++
		}
		return nil
	})
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return 0, fmt.Errorf("briefstore: count briefs: %w", err)
	}
	if err := os.RemoveAll(s.root); err != nil {
		return removed, fmt.Errorf("briefstore: clear briefs: %w", err)
	}
	return removed, nil
}

// Prune removes leftover briefs on startup.
func (s *Store) Prune() (int, error) {
	return s.Clear()
}

func (s *Store) activeManifest(owner, repo string, number int) (string, storedManifest, error) {
	prDir := s.prDir(owner, repo, number)
	if !s.owns(prDir) {
		return "", storedManifest{}, invalid("brief path is outside the store root")
	}
	entries, err := os.ReadDir(prDir)
	if errors.Is(err, os.ErrNotExist) {
		return "", storedManifest{}, notFound("no brief for this pull request; call start_review first")
	}
	if err != nil {
		return "", storedManifest{}, fmt.Errorf("briefstore: read brief directory: %w", err)
	}
	type candidate struct {
		dir      string
		manifest storedManifest
		modTime  time.Time
	}
	candidates := make([]candidate, 0, 1)
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		dir := filepath.Join(prDir, entry.Name())
		if !s.owns(dir) {
			continue
		}
		data, err := os.ReadFile(filepath.Join(dir, manifestName))
		if err != nil {
			continue
		}
		var manifest storedManifest
		if err := json.Unmarshal(data, &manifest); err != nil {
			continue
		}
		modTime := time.Time{}
		if info, err := entry.Info(); err == nil {
			modTime = info.ModTime()
		}
		candidates = append(candidates, candidate{dir: dir, manifest: manifest, modTime: modTime})
	}
	if len(candidates) == 0 {
		return "", storedManifest{}, notFound("no brief for this pull request; call start_review first")
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		return candidates[i].modTime.After(candidates[j].modTime)
	})
	return candidates[0].dir, candidates[0].manifest, nil
}

func (s *Store) prDir(owner, repo string, number int) string {
	return filepath.Join(s.root, owner, repo, strconv.Itoa(number))
}

func (s *Store) owns(path string) bool {
	rel, err := filepath.Rel(s.root, path)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

func writeAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, dirMode); err != nil {
		return fmt.Errorf("briefstore: create directory: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("briefstore: create temp file: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(fileMode); err != nil {
		tmp.Close()
		return fmt.Errorf("briefstore: chmod file: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("briefstore: write file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("briefstore: write file: %w", err)
	}
	if err := os.Rename(name, path); err != nil {
		return fmt.Errorf("briefstore: commit file: %w", err)
	}
	return nil
}

func splitLines(body string) []string {
	if body == "" {
		return []string{}
	}
	lines := strings.Split(body, "\n")
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	return lines
}

func lineCount(body string) int {
	return len(splitLines(body))
}
