// Package diff splits and highlights unified diffs.
package diff

import (
	"encoding/json"
	"strings"
)

// File is one file in a pull request diff.
type File struct {
	Path      string      `json:"path"`
	OldPath   string      `json:"oldPath,omitempty"`
	Status    string      `json:"status" enum:"added,removed,modified,renamed" doc:"What happened to the file"`
	Additions int         `json:"additions"`
	Deletions int         `json:"deletions"`
	Patch     string      `json:"patch"`
	Hunks     []Hunk      `json:"hunks,omitempty"`
	Binary    bool        `json:"binary"`
	Kinds     []string    `json:"kinds,omitempty"`
	Review    *FileReview `json:"review,omitempty"`
}

// Response is the route payload. HeadSHA names the commit the diff belongs to,
// so a client can never mistake an older diff for the current head.
type Response struct {
	BaseSHA     string       `json:"baseSHA,omitempty"`
	BaseBranch  string       `json:"baseBranch,omitempty"`
	HeadSHA     string       `json:"headSHA"`
	Files       []File       `json:"files"`
	Walkthrough *Walkthrough `json:"walkthrough,omitempty" doc:"Deterministic ordered path through the changed hunks"`
}

// Parse splits a unified diff into files. Malformed input still produces
// whatever files could be identified; it never panics.
func Parse(unified []byte) []File {
	text := strings.ReplaceAll(string(unified), "\r\n", "\n")
	text = strings.TrimSuffix(text, "\n")
	if text == "" {
		return []File{}
	}

	files := make([]File, 0)
	var current *File
	var patch strings.Builder
	var oldPath, newPath, headerPath string
	var inHunk bool

	flush := func() {
		if current == nil {
			return
		}
		switch {
		case newPath != "":
			current.Path = newPath
		case oldPath != "":
			current.Path = oldPath
		case headerPath != "":
			current.Path = headerPath
		}
		if oldPath != "" && oldPath != current.Path {
			current.OldPath = oldPath
		}
		current.Patch = patch.String()
		files = append(files, *current)
		current = nil
		patch.Reset()
	}

	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "diff --git ") {
			flush()
			current = &File{Status: "modified"}
			oldPath, newPath = "", ""
			inHunk = false
			headerPath = diffHeaderPath(strings.TrimPrefix(line, "diff --git "))
			patch.WriteString(line)
			patch.WriteByte('\n')
			continue
		}
		if current == nil {
			continue
		}

		patch.WriteString(line)
		patch.WriteByte('\n')

		switch {
		case strings.HasPrefix(line, "@@"):
			inHunk = true
		case !inHunk && strings.HasPrefix(line, "new file mode"):
			current.Status = "added"
		case !inHunk && strings.HasPrefix(line, "deleted file mode"):
			current.Status = "removed"
		case !inHunk && strings.HasPrefix(line, "rename from "):
			oldPath = cleanPath(strings.TrimPrefix(line, "rename from "))
			current.Status = "renamed"
		case !inHunk && strings.HasPrefix(line, "rename to "):
			newPath = cleanPath(strings.TrimPrefix(line, "rename to "))
			current.Status = "renamed"
		case !inHunk && strings.HasPrefix(line, "--- "):
			oldPath = cleanPath(strings.TrimPrefix(line, "--- "))
		case !inHunk && strings.HasPrefix(line, "+++ "):
			newPath = cleanPath(strings.TrimPrefix(line, "+++ "))
		case strings.HasPrefix(line, "Binary files "), line == "GIT binary patch":
			current.Binary = true
		case current.Binary:
			// Binary payload is not line-countable.
		case strings.HasPrefix(line, "+"):
			current.Additions++
		case strings.HasPrefix(line, "-"):
			current.Deletions++
		}
	}
	flush()

	if files == nil {
		return []File{}
	}
	return files
}

func diffHeaderPath(header string) string {
	if index := strings.Index(header, " b/"); index >= 0 {
		return cleanPath("b/" + header[index+3:])
	}
	parts := strings.Fields(header)
	if len(parts) == 2 {
		return cleanPath(parts[1])
	}
	return ""
}

func cleanPath(raw string) string {
	path := strings.TrimSpace(raw)
	if index := strings.IndexByte(path, '\t'); index >= 0 {
		path = path[:index]
	}
	if path == "/dev/null" || path == "" {
		return ""
	}
	if strings.HasPrefix(path, `"`) && strings.HasSuffix(path, `"`) {
		var unquoted string
		if err := json.Unmarshal([]byte(path), &unquoted); err == nil {
			path = unquoted
		}
	}
	path = strings.TrimPrefix(path, "a/")
	path = strings.TrimPrefix(path, "b/")
	return path
}
