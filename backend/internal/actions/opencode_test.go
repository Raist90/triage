package actions

import (
	"encoding/json"
	"os"
	"path/filepath"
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
	want := map[string]string{
		"deepseek":    "deepseek-flash",
		"opencode-go": "deepseek-v4.1-flash",
	}
	for provider, model := range want {
		variants := cfg.Providers[provider].Models[model].Variants
		if len(variants) != 1 || variants[0].ID != "none" {
			t.Fatalf("%s/%s variants = %+v, want one none variant", provider, model, variants)
		}
		thinking, ok := variants[0].Body["thinking"].(map[string]any)
		if !ok || thinking["type"] != "disabled" {
			t.Fatalf("%s/%s thinking body = %+v, want type disabled", provider, model, variants[0].Body)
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

func TestVerifyReviewPermissions(t *testing.T) {
	if err := verifyReviewPermissions(reviewPermissions); err != nil {
		t.Fatalf("review permissions rejected: %v", err)
	}
	allowAll := []opencodePermission{{Action: "*", Resource: "*", Effect: "allow"}}
	if err := verifyReviewPermissions(allowAll); err == nil {
		t.Fatal("allow-all permissions must be rejected")
	}
}
