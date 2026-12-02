package actions

import "testing"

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

func TestVerifyReviewPermissions(t *testing.T) {
	if err := verifyReviewPermissions(reviewPermissions); err != nil {
		t.Fatalf("review permissions rejected: %v", err)
	}
	allowAll := []opencodePermission{{Action: "*", Resource: "*", Effect: "allow"}}
	if err := verifyReviewPermissions(allowAll); err == nil {
		t.Fatal("allow-all permissions must be rejected")
	}
}
