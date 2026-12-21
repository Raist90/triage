package runner

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestApproval(t *testing.T) {
	path := filepath.Join(t.TempDir(), "runner.json")
	config := Config{Executable: "/path with spaces/cli", Args: []string{"exec", "$HOME"}, Env: map[string]string{"KEY": "private", "OTHER": "delete"}}
	if err := Save(path, config); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("approval file %v, %v", info, err)
	}
	config.Env = map[string]string{"KEY": ""}
	if err := Save(path, config); err != nil {
		t.Fatal(err)
	}
	saved, err := Load(path)
	config.Env["KEY"] = "private"
	if err != nil || !reflect.DeepEqual(config, saved) {
		t.Fatalf("unexpected approval %v, %v", saved, err)
	}
	view, err := json.Marshal(saved.View())
	if err != nil || strings.Contains(string(view), "private") || !strings.Contains(string(view), "KEY") {
		t.Fatalf("unexpected preview %s, %v", view, err)
	}
}

func TestInvalidApproval(t *testing.T) {
	path := filepath.Join(t.TempDir(), "runner.json")
	if Save(path, Config{Executable: "relative"}) == nil {
		t.Fatal("accepted relative path")
	}
	for _, key := range []string{"GITHUB_TOKEN", "LINEAR_API_KEY", "triage_secret", "K=V", ""} {
		err := Save(path, Config{Executable: "/bin/cli", Env: map[string]string{key: "private"}})
		if err == nil || strings.Contains(err.Error(), "private") {
			t.Fatalf("invalid key %q, err %v", key, err)
		}
	}
}
