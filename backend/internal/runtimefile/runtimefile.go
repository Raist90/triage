// Package runtimefile manages the loopback handshake the harness-facing MCP
// bridge reads. The file lives under ~/.triage and has mode 0600 because it
// carries the sidecar's per-process bearer token.
package runtimefile

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// File is the runtime handshake written by the running sidecar.
type File struct {
	Port  int    `json:"port"`
	Token string `json:"token"`
	PID   int    `json:"pid"`
}

// DefaultPath is ~/.triage/runtime.json.
func DefaultPath() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("runtimefile: resolve home directory: %w", err)
	}
	return filepath.Join(home, ".triage", "runtime.json"), nil
}

// Write atomically replaces path with a 0600 JSON file. The directory is
// created 0700. A failure never leaves a partial handshake behind.
func Write(path string, file File) error {
	if file.Port <= 0 || file.Token == "" || file.PID <= 0 {
		return errors.New("runtimefile: invalid handshake")
	}
	data, err := json.Marshal(file)
	if err != nil {
		return fmt.Errorf("runtimefile: encode: %w", err)
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("runtimefile: create directory: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".runtime-*")
	if err != nil {
		return fmt.Errorf("runtimefile: create temp file: %w", err)
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return fmt.Errorf("runtimefile: chmod: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("runtimefile: write: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("runtimefile: write: %w", err)
	}
	if err := os.Rename(name, path); err != nil {
		return fmt.Errorf("runtimefile: commit: %w", err)
	}
	return nil
}

// Read loads the current runtime handshake.
func Read(path string) (File, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return File{}, fmt.Errorf("runtimefile: read: %w", err)
	}
	var file File
	if err := json.Unmarshal(data, &file); err != nil {
		return File{}, fmt.Errorf("runtimefile: decode: %w", err)
	}
	if file.Port <= 0 || file.Token == "" || file.PID <= 0 {
		return File{}, errors.New("runtimefile: invalid handshake")
	}
	return file, nil
}

// RemoveOwned removes path only when it still names pid's handshake. A missing
// file or one written by another process is left alone.
func RemoveOwned(path string, pid int) error {
	file, err := Read(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return nil
	}
	if file.PID != pid {
		return nil
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("runtimefile: remove: %w", err)
	}
	return nil
}
