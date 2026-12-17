// Package atomicfile writes private files atomically with owner-only modes.
package atomicfile

import (
	"fmt"
	"os"
	"path/filepath"
)

const (
	// DirMode is the mode of directories created for atomic files.
	DirMode = 0o700
	// FileMode is the mode of the written file.
	FileMode = 0o600
)

// WriteFile creates parent directories with DirMode and atomically replaces
// path with data in a temporary file with FileMode. A failure removes the
// temporary file and leaves path untouched.
func WriteFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, DirMode); err != nil {
		return fmt.Errorf("create directory: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(FileMode); err != nil {
		tmp.Close()
		return fmt.Errorf("chmod file: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("write file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("write file: %w", err)
	}
	if err := os.Rename(name, path); err != nil {
		return fmt.Errorf("commit file: %w", err)
	}
	return nil
}
