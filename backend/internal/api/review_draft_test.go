package api

import (
	"testing"

	"github.com/Raist90/triage/backend/internal/github"
)

func TestPublishedFindingIDsIgnoreOutdatedComments(t *testing.T) {
	ids := publishedFindingIDs([]github.InlineComment{
		{Body: "<!-- triage:finding:F1 -->\n\n**warning** anchored"},
		{Body: "<!-- triage:finding:F2 -->\n\n**warning** moved", Outdated: true},
		{Body: "Looks good"},
	})

	if _, ok := ids["F1"]; !ok {
		t.Fatal("anchored finding F1 should count as published")
	}
	if _, ok := ids["F2"]; ok {
		t.Fatal("outdated finding F2 should be publishable again")
	}
	if len(ids) != 1 {
		t.Fatalf("published ids = %v, want only F1", ids)
	}
}
