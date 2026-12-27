package github

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Raist90/triage/backend/internal/gql"
)

func TestDetailLinkedPRs(t *testing.T) {
	for _, tc := range []struct {
		base, state string
		want        int
	}{
		{"stack", "OPEN", 1}, {"trunk", "OPEN", 0}, {"stack", "MERGED", 0},
	} {
		t.Run(tc.base+tc.state, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Write([]byte(`{"data":{"repository":{"pullRequest":{
 "number":42,"state":"` + tc.state + `","baseRefName":"` + tc.base + `",
 "repository":{"nameWithOwner":"acme/web","defaultBranchRef":{"name":"trunk"}},
 "baseRef":{"associatedPullRequests":{"nodes":[
 {"number":42,"repository":{"nameWithOwner":"Acme/Web"}},
 {"number":10,"title":"Parent","repository":{"nameWithOwner":"acme/web"}}
 ]}}
 }}}}`))
			}))
			defer server.Close()
			client := &Client{token: "test", gql: gql.NewClient(server.URL, "test")}
			pr, err := client.GetPR(context.Background(), "acme", "web", 42)
			if err != nil {
				t.Fatal(err)
			}
			if len(pr.LinkedPRs) != tc.want || (tc.want == 1 && pr.LinkedPRs[0] != (LinkedPR{Repo: "acme/web", Number: 10, Title: "Parent"})) {
				t.Fatalf("unexpected links: %+v", pr.LinkedPRs)
			}
		})
	}
}
