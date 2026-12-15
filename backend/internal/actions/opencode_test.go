package actions

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestOpencodeParserAccumulatesTextAndUsage(t *testing.T) {
	parser := newStreamParser(true)
	lines := []string{
		`{"type":"step_start"}`,
		`{"type":"text","part":{"type":"text","text":"{\"findings\":"}}`,
		`{"type":"text","part":{"type":"text","text":"[]}"}}`,
		`{"type":"step_finish","part":{"cost":0.01,"tokens":{"input":10,"output":4}}}`,
	}
	for _, line := range lines {
		update, err := parser.parse([]byte(line))
		if err != nil {
			t.Fatalf("parse(%s): %v", line, err)
		}
		if update.final != nil {
			t.Fatal("opencode has no terminal result event")
		}
	}
	final := parser.final()
	if final == nil {
		t.Fatal("final is nil")
	}
	if final.markdown != `{"findings":[]}` {
		t.Fatalf("markdown = %q", final.markdown)
	}
	if final.usage.InputTokens != 10 || final.usage.OutputTokens != 4 || final.usage.TotalCostUSD != 0.01 {
		t.Fatalf("usage = %+v", final.usage)
	}
	if final.isError {
		t.Fatal("clean run marked as an error")
	}

	errParser := newStreamParser(true)
	if _, err := errParser.parse([]byte(`{"type":"error","error":{"message":"model unavailable"}}`)); err != nil {
		t.Fatalf("parse error event: %v", err)
	}
	errFinal := errParser.final()
	if errFinal == nil || !errFinal.isError || errFinal.errorMessage != "model unavailable" {
		t.Fatalf("error final = %+v", errFinal)
	}
}

func TestOpencodeParserEmptyFinalIsNil(t *testing.T) {
	parser := newStreamParser(true)
	if _, err := parser.parse([]byte(`{"type":"step_start"}`)); err != nil {
		t.Fatalf("parse: %v", err)
	}
	if final := parser.final(); final != nil {
		t.Fatalf("empty run final = %+v, want nil", final)
	}
}

func TestOpencodeEnvIsolatesProjectConfig(t *testing.T) {
	t.Setenv("OPENCODE_DISABLE_PROJECT_CONFIG", "0")
	t.Setenv("OPENCODE_CONFIG_DIR", "/tmp/user-config")
	t.Setenv("OPENCODE_CONFIG", "/tmp/user-config.json")
	env := opencodeEnv("/tmp/triage-opencode")
	if got := envValue(env, "OPENCODE_CONFIG_DIR"); got != "/tmp/triage-opencode" {
		t.Fatalf("config dir = %q, want the app config dir", got)
	}
	if got := envValue(env, "OPENCODE_DISABLE_PROJECT_CONFIG"); got != "1" {
		t.Fatalf("project config disable = %q, want 1", got)
	}
	if got := envValue(env, "OPENCODE_CONFIG"); got != "" {
		t.Fatalf("inherited config file = %q, want it removed", got)
	}
}

func TestOpencodeSystemPromptCarriesSchema(t *testing.T) {
	prompt := opencodeSystemPrompt()
	for _, want := range []string{`"safeToMerge"`, `"findings"`, `"evidence"`} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("system prompt does not contain %s", want)
		}
	}
}

func TestOpencodeSystemPromptIsToolFree(t *testing.T) {
	prompt := opencodeSystemPrompt()
	for _, want := range []string{
		"no filesystem, shell or network tools",
		"Work in one pass",
		"at most five findings",
	} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("system prompt is missing %q", want)
		}
	}
}

func TestEnsureOpencodeConfigDefinesNoThinkingVariant(t *testing.T) {
	dir := t.TempDir()
	if err := EnsureOpencodeConfig(dir); err != nil {
		t.Fatalf("EnsureOpencodeConfig: %v", err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "opencode.json"))
	if err != nil {
		t.Fatalf("read config: %v", err)
	}
	var cfg opencodeConfig
	if err := json.Unmarshal(data, &cfg); err != nil {
		t.Fatalf("decode config: %v", err)
	}
	want := map[string]struct {
		model string
		body  map[string]any
	}{
		"deepseek": {
			model: "deepseek-flash",
			body:  map[string]any{"thinking": map[string]any{"type": "disabled"}},
		},
		"opencode-go": {
			model: "deepseek-v4.1-flash",
			body:  map[string]any{"reasoning": map[string]any{"effort": "none"}},
		},
	}
	for provider, spec := range want {
		variants := cfg.Providers[provider].Models[spec.model].Variants
		if len(variants) != 1 || variants[0].ID != "none" {
			t.Fatalf("%s/%s variants = %+v, want one none variant", provider, spec.model, variants)
		}
		if !reflect.DeepEqual(variants[0].Body, spec.body) {
			t.Fatalf("%s/%s body = %+v, want %+v", provider, spec.model, variants[0].Body, spec.body)
		}
	}
}

func envValue(env []string, key string) string {
	prefix := key + "="
	for _, value := range env {
		if strings.HasPrefix(value, prefix) {
			return strings.TrimPrefix(value, prefix)
		}
	}
	return ""
}

func TestParseOpencodeVersion(t *testing.T) {
	minimum, err := parseOpencodeVersion(MinOpencodeVersion)
	if err != nil || minimum != minOpencodeVersion {
		t.Fatalf("MinOpencodeVersion %q parses to %v (%v), want %v",
			MinOpencodeVersion, minimum, err, minOpencodeVersion)
	}
	tests := []struct {
		output string
		want   [3]int
		bad    bool
	}{
		{output: "opencode v2.4.4\n", want: [3]int{2, 4, 4}},
		{output: "2.10.0", want: [3]int{2, 10, 0}},
		{output: "opencode v2.4", want: [3]int{2, 4, 0}},
		{output: "opencode v2.4.4-dev+abc", want: [3]int{2, 4, 4}},
		{output: "opencode\n", bad: true},
	}
	for _, test := range tests {
		got, err := parseOpencodeVersion(test.output)
		if test.bad {
			if err == nil {
				t.Fatalf("parseOpencodeVersion(%q) = %v, want an error", test.output, got)
			}
			continue
		}
		if err != nil || got != test.want {
			t.Fatalf("parseOpencodeVersion(%q) = %v (%v), want %v", test.output, got, err, test.want)
		}
	}
}

func TestVerifyOpencodeVersionGatesOlderCLIs(t *testing.T) {
	cli := func(t *testing.T, output string) string {
		t.Helper()
		path := filepath.Join(t.TempDir(), "opencode")
		if err := os.WriteFile(path, []byte("#!/bin/sh\necho '"+output+"'\n"), 0o755); err != nil {
			t.Fatalf("write stub: %v", err)
		}
		return path
	}

	if err := VerifyOpencodeVersion(context.Background(), cli(t, "opencode v2.4.3")); err == nil {
		t.Fatal("an older CLI must be rejected")
	}
	if err := VerifyOpencodeVersion(context.Background(), cli(t, "opencode v2.4.4")); err != nil {
		t.Fatalf("minimum version rejected: %v", err)
	}
	if err := VerifyOpencodeVersion(context.Background(), cli(t, "opencode v2.5.0")); err != nil {
		t.Fatalf("newer version rejected: %v", err)
	}
	if err := VerifyOpencodeVersion(context.Background(), cli(t, "opencode")); err == nil {
		t.Fatal("an unparseable version must be rejected")
	}
}

func TestVerifyReviewPermissions(t *testing.T) {
	denyAll := opencodePermission{Action: "*", Resource: "*", Effect: "deny"}
	allowAll := opencodePermission{Action: "*", Resource: "*", Effect: "allow"}
	allow := func(action, resource string) opencodePermission {
		return opencodePermission{Action: action, Resource: resource, Effect: "allow"}
	}
	tests := []struct {
		name        string
		permissions []opencodePermission
		wantErr     bool
	}{
		{name: "deny all", permissions: reviewPermissions},
		{name: "allow all", permissions: []opencodePermission{allowAll}, wantErr: true},
		{
			// A single action re-allowed after the wildcard deny leaves that
			// tool open; the gate must reject it.
			name:        "allow after wildcard deny",
			permissions: []opencodePermission{denyAll, allow("edit", "*")},
			wantErr:     true,
		},
		{
			name:        "shell allowed after wildcard deny",
			permissions: []opencodePermission{denyAll, allow("shell", "*")},
			wantErr:     true,
		},
		{
			// effectFor matches on action only, so a resource-scoped allow is
			// still a hole and must fail the check.
			name:        "resource scoped allow after wildcard deny",
			permissions: []opencodePermission{denyAll, allow("read", "src/*")},
			wantErr:     true,
		},
		{
			// Last match wins: a later wildcard deny overrides an earlier allow.
			name:        "wildcard deny after allow",
			permissions: []opencodePermission{allow("edit", "*"), denyAll},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := verifyReviewPermissions(test.permissions)
			if test.wantErr && err == nil {
				t.Fatal("permissions must be rejected")
			}
			if !test.wantErr && err != nil {
				t.Fatalf("permissions rejected: %v", err)
			}
		})
	}
}
