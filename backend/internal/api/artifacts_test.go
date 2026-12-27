package api

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/actions"
	"github.com/Raist90/triage/backend/internal/config"
)

func TestClearArtifactsRoute(t *testing.T) {
	store := actions.NewStore(t.TempDir())
	if err := store.Put("acme", "web", 1, actions.Artifact{
		ActionID:  actions.ActionReview,
		SHA:       "aaaaaaa",
		CreatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.Put("acme", "web", 1, actions.Artifact{
		ActionID:  actions.ActionExplain,
		SHA:       "aaaaaaa",
		CreatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}

	server := NewServer(config.Default(), nil, nil, store, nil, nil, nil, nil, testToken, nil)
	recorder := serve(server.Handler(), "POST", "/artifacts/clear", "")
	if recorder.Code != 200 {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	var body struct {
		Cleared int `json:"cleared"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if body.Cleared != 2 {
		t.Fatalf("cleared = %d, want 2", body.Cleared)
	}
	if _, ok := store.Latest("acme", "web", 1, actions.ActionReview); ok {
		t.Fatal("review artifact survived clear route")
	}
	if _, ok := store.Latest("acme", "web", 1, actions.ActionExplain); ok {
		t.Fatal("explain artifact survived clear route")
	}
}
