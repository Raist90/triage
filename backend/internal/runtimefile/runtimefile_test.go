package runtimefile

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWriteReadAndRemoveOwned(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".triage", "runtime.json")
	file := File{Port: 4321, Token: "secret", PID: 100}
	if err := Write(path, file); err != nil {
		t.Fatalf("Write: %v", err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o, want 0600", info.Mode().Perm())
	}
	got, err := Read(path)
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if got != file {
		t.Fatalf("Read = %+v, want %+v", got, file)
	}

	// Another process's file is left alone.
	if err := RemoveOwned(path, file.PID+1); err != nil {
		t.Fatalf("RemoveOwned other pid: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("file removed by non-owner: %v", err)
	}
	if err := RemoveOwned(path, file.PID); err != nil {
		t.Fatalf("RemoveOwned: %v", err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("file survived owner cleanup: %v", err)
	}
	if err := RemoveOwned(path, file.PID); err != nil {
		t.Fatalf("RemoveOwned missing file: %v", err)
	}
}

func TestWriteRejectsInvalidHandshake(t *testing.T) {
	path := filepath.Join(t.TempDir(), "runtime.json")
	if err := Write(path, File{Port: 0, Token: "x", PID: 1}); err == nil {
		t.Fatal("Write accepted an invalid port")
	}
	if err := Write(path, File{Port: 1, Token: "", PID: 1}); err == nil {
		t.Fatal("Write accepted an empty token")
	}
}
