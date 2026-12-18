package api

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Raist90/triage/backend/internal/review"
)

func gitTest(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v in %s: %v\n%s", args, dir, err, out)
	}
	return strings.TrimSpace(string(out))
}

func pushPRHead(t *testing.T, api *testAPI, body string) string {
	t.Helper()
	if err := os.WriteFile(filepath.Join(api.work, "README.md"), []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	gitTest(t, api.work, "add", "README.md")
	gitTest(t, api.work, "commit", "-m", "update readme")
	gitTest(t, api.work, "push", "origin", "HEAD:refs/pull/1/head")
	head := gitTest(t, api.work, "rev-parse", "HEAD")
	diff := gitTest(t, api.work, "diff", "origin/main", head, "--", "README.md") + "\n"
	api.head = head
	api.provider.head = head
	api.provider.diff = diff
	return head
}

func dismissViaHTTP(t *testing.T, api *testAPI, findingID string) review.Review {
	t.Helper()
	res := serveRequest(api.server.Handler(), http.MethodPost, "/pr/acme/web/1/review/findings/"+findingID+"/dismiss", "", "Bearer token")
	if res.Code != http.StatusOK {
		t.Fatalf("dismiss %s status = %d, body = %s", findingID, res.Code, res.Body.String())
	}
	return decodeReviewBody(t, res.Body.Bytes())
}

func saveFinding(title, claim, evidence string) map[string]any {
	return map[string]any{
		"severity": "warning", "category": "risk", "title": title,
		"claim": claim, "file": "README.md", "evidence": evidence,
	}
}

func TestMCPDismissedFindingIsFilteredFromSaveAndCounts(t *testing.T) {
	api := newTestAPI(t)
	if _, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1}); isErr {
		t.Fatal("start_review failed")
	}
	saved, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict": map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": []any{
			saveFinding("Skipped commit", "The early return skips commit.", "head"),
		},
	})
	if isErr {
		t.Fatalf("save_review error = %v", saved)
	}
	findingID := saved["findings"].([]any)[0].(map[string]any)["id"].(string)
	dismissViaHTTP(t, api, findingID)

	filtered, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head, "replace": true,
		"verdict": map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": []any{
			saveFinding("Skipped commit", "The early return skips commit.", "head"),
		},
	})
	if isErr {
		t.Fatalf("filtered save_review error = %v", filtered)
	}
	if int(filtered["kept"].(float64)) != 0 || int(filtered["dismissed"].(float64)) != 1 {
		t.Fatalf("filtered counts = %v, want kept 0 dismissed 1", filtered)
	}
	if int(filtered["dropped"].(float64)) != 0 || int(filtered["unverified"].(float64)) != 0 {
		t.Fatalf("dismissed findings must not count as dropped or unverified: %v", filtered)
	}
	if filtered["safeToMerge"] != false {
		t.Fatalf("dismissal alone must not flip the model's unsafe verdict: %v", filtered)
	}
	artifact, ok := api.store.Get("acme", "web", 1, api.head, "review")
	if !ok || artifact.Review == nil || len(artifact.Review.Findings) != 0 || len(artifact.Review.Dismissed) != 1 {
		t.Fatalf("artifact after filtered save = %+v ok=%v", artifact, ok)
	}
	summary, isErr := callTool(t, api.server.mcp, "get_pr", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("get_pr error = %v", summary)
	}
	prReview := summary["review"].(map[string]any)
	if int(prReview["findingCount"].(float64)) != 0 {
		t.Fatalf("get_pr findingCount = %v, want 0", prReview["findingCount"])
	}
}

func TestMCPDismissalReconcilesAcrossHeadsAndExpires(t *testing.T) {
	api := newTestAPI(t)
	headA := pushPRHead(t, api, "head\nline two\nline three\nline four\nline five\n")
	if _, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1}); isErr {
		t.Fatal("start_review A failed")
	}
	saved, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": headA,
		"verdict": map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": []any{
			saveFinding("Skipped commit", "The early return skips commit.", "line three"),
		},
	})
	if isErr {
		t.Fatalf("save_review A error = %v", saved)
	}
	findingID := saved["findings"].([]any)[0].(map[string]any)["id"].(string)
	dismissViaHTTP(t, api, findingID)

	headB := pushPRHead(t, api, "inserted\nhead\nline two\nline three\nline four\nline five\n")
	briefB, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review B error = %v", briefB)
	}
	ledger, err := api.dismissals.List("acme", "web", 1)
	if err != nil || len(ledger) != 1 {
		t.Fatalf("ledger after B = %+v err=%v", ledger, err)
	}
	if ledger[0].InvalidatedHead != "" || ledger[0].CheckedHead != headB || ledger[0].Finding.Line != 4 {
		t.Fatalf("ledger after unrelated insertion = %+v", ledger[0])
	}
	foundSection := false
	for _, raw := range briefB["sections"].([]any) {
		section := raw.(map[string]any)
		if section["name"] != "dismissed-findings" {
			continue
		}
		foundSection = true
		data, err := os.ReadFile(section["path"].(string))
		if err != nil {
			t.Fatal(err)
		}
		text := string(data)
		for _, want := range []string{"Key: " + ledger[0].Key, "Severity: warning", "Category: risk", "File: README.md", "Line: 4", "Title: Skipped commit", "Claim: The early return skips commit."} {
			if !strings.Contains(text, want) {
				t.Fatalf("dismissed-findings section missing %q: %s", want, text)
			}
		}
	}
	if !foundSection {
		t.Fatalf("start_review B manifest missing dismissed-findings: %v", briefB["sections"])
	}
	filteredB, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": headB,
		"verdict": map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": []any{
			saveFinding("Skipped commit", "The early return skips commit.", "line three"),
		},
	})
	if isErr {
		t.Fatalf("save_review B error = %v", filteredB)
	}
	if int(filteredB["kept"].(float64)) != 0 || int(filteredB["dismissed"].(float64)) != 1 {
		t.Fatalf("active dismissal did not survive new head: %v", filteredB)
	}

	headC := pushPRHead(t, api, "inserted\nhead\nline two\nline three changed\nline four\nline five\n")
	briefC, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review C error = %v", briefC)
	}
	ledger, _ = api.dismissals.List("acme", "web", 1)
	if len(ledger) != 1 || ledger[0].InvalidatedHead != headC {
		t.Fatalf("ledger after cited hunk change = %+v, want invalidated at %s", ledger, headC)
	}
	for _, raw := range briefC["sections"].([]any) {
		if raw.(map[string]any)["name"] == "dismissed-findings" {
			t.Fatalf("expired dismissal still in brief sections: %v", briefC["sections"])
		}
	}
	reportedC, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": headC,
		"verdict": map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": []any{
			saveFinding("Skipped commit", "The early return skips commit.", "line three changed"),
		},
	})
	if isErr {
		t.Fatalf("save_review C error = %v", reportedC)
	}
	if int(reportedC["kept"].(float64)) != 1 {
		t.Fatalf("expired dismissal suppressed finding: %v", reportedC)
	}
	artifact, _ := api.store.Get("acme", "web", 1, headC, "review")
	if artifact == nil || artifact.Review == nil || len(artifact.Review.Findings) != 1 || len(artifact.Review.Dismissed) != 1 || artifact.Review.Dismissed[0].InvalidatedHead != headC {
		t.Fatalf("artifact C = %+v", artifact)
	}

	headD := pushPRHead(t, api, "inserted\nhead\nline two\nline three\nline four\nline five\n")
	briefD, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1})
	if isErr {
		t.Fatalf("start_review D error = %v", briefD)
	}
	ledger, _ = api.dismissals.List("acme", "web", 1)
	if len(ledger) != 1 || ledger[0].InvalidatedHead != headC {
		t.Fatalf("revert reactivated expired dismissal: %+v", ledger)
	}
	for _, raw := range briefD["sections"].([]any) {
		if raw.(map[string]any)["name"] == "dismissed-findings" {
			t.Fatalf("expired dismissal returned to brief after revert: %v", briefD["sections"])
		}
	}
	reportedD, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": headD,
		"verdict": map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": []any{
			saveFinding("Skipped commit", "The early return skips commit.", "line three"),
		},
	})
	if isErr {
		t.Fatalf("save_review D error = %v", reportedD)
	}
	if int(reportedD["kept"].(float64)) != 1 {
		t.Fatalf("reverted expired dismissal suppressed finding: %v", reportedD)
	}
}

func TestSameHeadReplaceDoesNotReuseDismissedID(t *testing.T) {
	api := newTestAPI(t)
	if _, isErr := callTool(t, api.server.mcp, "start_review", map[string]any{"repo": "acme/web", "number": 1}); isErr {
		t.Fatal("start_review failed")
	}
	saved, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head,
		"verdict": map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": []any{
			saveFinding("Old concern", "Old claim.", "head"),
		},
	})
	if isErr {
		t.Fatalf("save_review error = %v", saved)
	}
	findingID := saved["findings"].([]any)[0].(map[string]any)["id"].(string)
	dismissViaHTTP(t, api, findingID)

	replaced, isErr := callTool(t, api.server.mcp, "save_review", map[string]any{
		"repo": "acme/web", "number": 1, "headSHA": api.head, "replace": true,
		"verdict": map[string]any{"safeToMerge": false, "summary": "Needs work."},
		"findings": []any{
			saveFinding("New concern", "New claim.", "head"),
		},
	})
	if isErr {
		t.Fatalf("replace save_review error = %v", replaced)
	}
	newID := replaced["findings"].([]any)[0].(map[string]any)["id"].(string)
	if newID == findingID {
		t.Fatalf("new finding reused dismissed id %q", newID)
	}
}

func TestMCPContractHasNoDismissInput(t *testing.T) {
	api := newTestAPI(t)
	raw, respond := api.server.mcp.Handle(context.Background(), []byte(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	if !respond {
		t.Fatal("tools/list did not respond")
	}
	var frame struct {
		Result struct {
			Tools []struct {
				Name        string         `json:"name"`
				InputSchema map[string]any `json:"inputSchema"`
			} `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(raw, &frame); err != nil {
		t.Fatal(err)
	}
	for _, tool := range frame.Result.Tools {
		lower := strings.ToLower(tool.Name)
		if strings.Contains(lower, "dismiss") || strings.Contains(lower, "restore") {
			t.Fatalf("unexpected MCP tool %q", tool.Name)
		}
		props, _ := tool.InputSchema["properties"].(map[string]any)
		for name := range props {
			lowerProp := strings.ToLower(name)
			if strings.Contains(lowerProp, "dismiss") || strings.Contains(lowerProp, "restore") {
				t.Fatalf("tool %q exposes %q", tool.Name, name)
			}
		}
		if tool.Name == "read_brief" {
			sectionProps, _ := props["section"].(map[string]any)
			encoded, _ := json.Marshal(sectionProps)
			if !strings.Contains(string(encoded), "dismissed-findings") {
				t.Fatalf("read_brief section enum missing dismissed-findings: %s", encoded)
			}
		}
	}
}
