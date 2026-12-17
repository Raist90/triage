package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/config"
	"github.com/Raist90/triage/backend/internal/github"
)

type fakeCommitsProvider struct {
	*github.Client
	pr          github.PR
	commits     []github.PRCommit
	truncated   bool
	diffs       map[string]string
	etags       map[string]string
	etagCalls   map[string][]string
	listCalls   int
	diffCalls   map[string]int
	commitLists map[string][]github.PRCommit
	commitsHead string
	prDiffBody  string
	prDiffETag  string
	prDiffCalls int
	prDiffEtags []string
}

func (f *fakeCommitsProvider) GetPR(ctx context.Context, owner, repo string, number int) (github.PR, error) {
	return f.pr, nil
}

func (f *fakeCommitsProvider) ListPRCommits(ctx context.Context, owner, repo string, number int) (github.PRCommits, error) {
	f.listCalls++
	head := f.pr.HeadSHA
	if f.commitsHead != "" {
		head = f.commitsHead
	}
	commits := f.commits
	if f.commitLists != nil && f.commitLists[head] != nil {
		commits = f.commitLists[head]
	}
	return github.PRCommits{HeadSHA: head, Commits: commits, Truncated: f.truncated}, nil
}

func (f *fakeCommitsProvider) CommitDiff(ctx context.Context, owner, repo, sha, etag string) (github.DiffResult, error) {
	if f.diffCalls == nil {
		f.diffCalls = map[string]int{}
	}
	if f.etagCalls == nil {
		f.etagCalls = map[string][]string{}
	}
	f.diffCalls[sha]++
	f.etagCalls[sha] = append(f.etagCalls[sha], etag)
	if f.etags != nil && f.etags[sha] != "" && etag == f.etags[sha] {
		return github.DiffResult{NotModified: true, ETag: etag}, nil
	}
	responseETag := ""
	if f.etags != nil {
		responseETag = f.etags[sha]
	}
	return github.DiffResult{Body: []byte(f.diffs[sha]), ETag: responseETag}, nil
}

func (f *fakeCommitsProvider) Diff(ctx context.Context, owner, repo string, number int, etag string) (github.DiffResult, error) {
	f.prDiffCalls++
	f.prDiffEtags = append(f.prDiffEtags, etag)
	if f.prDiffETag != "" && etag == f.prDiffETag {
		return github.DiffResult{NotModified: true, ETag: etag}, nil
	}
	return github.DiffResult{Body: []byte(f.prDiffBody), ETag: f.prDiffETag}, nil
}

func newCommitsTestServer(t *testing.T, provider *fakeCommitsProvider) (*Server, http.Handler) {
	t.Helper()
	s := NewServer(config.Default(), cache.New(t.TempDir()), nil, nil, nil, nil, testToken, slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.github = provider
	return s, s.Handler()
}

func testSHA(ch byte) string {
	return strings.Repeat(string(ch), 40)
}

const sampleDiff = `diff --git a/src/app.test.ts b/src/app.test.ts
index 1111111..2222222 100644
--- a/src/app.test.ts
+++ b/src/app.test.ts
@@ -1,1 +1,2 @@
 context
+added line
`

func TestGetPRCommitsReturnsHeadAndEmptyList(t *testing.T) {
	provider := &fakeCommitsProvider{pr: github.PR{HeadSHA: testSHA('a')}}
	_, handler := newCommitsTestServer(t, provider)

	recorder := serve(handler, http.MethodGet, "/pr/acme/web/42/commits", "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if !strings.Contains(recorder.Body.String(), `"commits":[]`) {
		t.Fatalf("empty list encoded as null: %s", recorder.Body.String())
	}
	var got commitsResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != testSHA('a') || len(got.Commits) != 0 {
		t.Fatalf("response = %+v", got)
	}
}

func TestGetPRCommitsDoesNotCacheMovedHeadUnderOldKey(t *testing.T) {
	oldSHA, newSHA := testSHA('a'), testSHA('b')
	provider := &fakeCommitsProvider{
		pr:          github.PR{HeadSHA: oldSHA},
		commitsHead: newSHA,
		commitLists: map[string][]github.PRCommit{
			newSHA: {{SHA: newSHA, Title: "moved", Author: "octocat"}},
		},
	}
	server, handler := newCommitsTestServer(t, provider)

	recorder := serve(handler, http.MethodGet, "/pr/acme/web/42/commits", "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	var got commitsResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != newSHA {
		t.Fatalf("headSHA = %q, want actual head %q", got.HeadSHA, newSHA)
	}

	oldKey, err := cache.Key("github", prCommitsRoute, prCommitsVars{Owner: "acme", Repo: "web", Number: 42, HeadSHA: oldSHA})
	if err != nil {
		t.Fatal(err)
	}
	if entry, ok := server.cache.Lookup(oldKey); ok {
		t.Fatalf("commit list cached under the stale head: %+v", entry)
	}
	newKey, err := cache.Key("github", prCommitsRoute, prCommitsVars{Owner: "acme", Repo: "web", Number: 42, HeadSHA: newSHA})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := server.cache.Lookup(newKey); !ok {
		t.Fatal("commit list not cached under the head it describes")
	}
}

func TestGetPRCommitsUsesHeadScopedCache(t *testing.T) {
	a, b := testSHA('a'), testSHA('b')
	provider := &fakeCommitsProvider{
		pr: github.PR{HeadSHA: a},
		commitLists: map[string][]github.PRCommit{
			a: {{SHA: a, Title: "first", Author: "octocat", CommittedAt: "2026-01-01T00:00:00Z"}},
			b: {{SHA: b, Title: "second", Author: "octocat", CommittedAt: "2026-01-02T00:00:00Z"}},
		},
	}
	server, handler := newCommitsTestServer(t, provider)

	first := serve(handler, http.MethodGet, "/pr/acme/web/42/commits", "")
	if first.Code != http.StatusOK || !strings.Contains(first.Body.String(), `"title":"first"`) {
		t.Fatalf("first = %d %s", first.Code, first.Body.String())
	}
	// A second call for the same head is served from cache.
	again := serve(handler, http.MethodGet, "/pr/acme/web/42/commits", "")
	if again.Code != http.StatusOK || provider.listCalls != 1 {
		t.Fatalf("cached call status = %d, list calls = %d", again.Code, provider.listCalls)
	}

	provider.pr.HeadSHA = b
	server.invalidatePR("acme", "web", 42)
	second := serve(handler, http.MethodGet, "/pr/acme/web/42/commits", "")
	if second.Code != http.StatusOK || !strings.Contains(second.Body.String(), `"title":"second"`) {
		t.Fatalf("second = %d %s", second.Code, second.Body.String())
	}
	if provider.listCalls != 2 {
		t.Fatalf("list calls = %d, want 2", provider.listCalls)
	}
}

func TestGetPRCommitDiffValidatesSHAAndParsesFiles(t *testing.T) {
	sha := testSHA('a')
	provider := &fakeCommitsProvider{
		pr:      github.PR{HeadSHA: sha},
		commits: []github.PRCommit{{SHA: sha, Title: "one"}},
		diffs:   map[string]string{sha: sampleDiff},
	}
	_, handler := newCommitsTestServer(t, provider)

	// Not in the PR commit list.
	other := testSHA('b')
	missing := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+other, "")
	if missing.Code != http.StatusNotFound || !strings.Contains(missing.Body.String(), "commit is not part of this pull request") {
		t.Fatalf("unknown sha = %d %s", missing.Code, missing.Body.String())
	}

	// Malformed SHA rejected by the path pattern.
	bad := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/not-a-sha", "")
	if bad.Code != http.StatusUnprocessableEntity {
		t.Fatalf("bad sha status = %d %s", bad.Code, bad.Body.String())
	}

	recorder := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+sha, "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(recorder.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	for _, forbidden := range []string{"semanticAvailable", "semanticSummary", "complexity", "walkthrough", "review"} {
		if _, ok := raw[forbidden]; ok {
			t.Fatalf("commit diff leaked %s: %s", forbidden, recorder.Body.String())
		}
	}
	var got commitDiffResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.SHA != sha || len(got.Files) != 1 || got.Additions != 1 || got.Deletions != 0 {
		t.Fatalf("response = %+v", got)
	}
	file := got.Files[0]
	if file.Path != "src/app.test.ts" || len(file.Kinds) != 1 || file.Kinds[0] != "test" {
		t.Fatalf("file = %+v", file)
	}
	if len(file.Hunks) != 1 || len(file.Hunks[0].Lines) != 2 {
		t.Fatalf("hunks = %+v", file.Hunks)
	}
	if file.Review != nil {
		t.Fatalf("review = %+v, want nil", file.Review)
	}
	if strings.Contains(recorder.Body.String(), `"review"`) {
		t.Fatalf("review field present: %s", recorder.Body.String())
	}
}

func TestGetPRCommitDiffAcceptsUppercaseSHA(t *testing.T) {
	sha := testSHA('a')
	upper := strings.ToUpper(sha)
	provider := &fakeCommitsProvider{
		pr:      github.PR{HeadSHA: sha},
		commits: []github.PRCommit{{SHA: sha, Title: "one"}},
		diffs:   map[string]string{sha: sampleDiff},
	}
	_, handler := newCommitsTestServer(t, provider)

	recorder := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+upper, "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	var got commitDiffResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.SHA != sha {
		t.Fatalf("sha = %q, want %q", got.SHA, sha)
	}
	if provider.diffCalls[upper] != 0 || provider.diffCalls[sha] != 1 {
		t.Fatalf("diff calls = %v, want lookup normalized to %s", provider.diffCalls, sha)
	}
}

func TestGetPRCommitDiffServesCachedPatchAcrossHeadMove(t *testing.T) {
	oldSHA, newSHA := testSHA('a'), testSHA('b')
	provider := &fakeCommitsProvider{
		pr: github.PR{HeadSHA: oldSHA},
		commitLists: map[string][]github.PRCommit{
			oldSHA: {{SHA: oldSHA, Title: "old"}},
			newSHA: {{SHA: oldSHA, Title: "old"}, {SHA: newSHA, Title: "new"}},
		},
		diffs: map[string]string{
			oldSHA: sampleDiff,
			newSHA: sampleDiff,
		},
	}
	_, handler := newCommitsTestServer(t, provider)

	first := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+oldSHA, "")
	if first.Code != http.StatusOK {
		t.Fatalf("first = %d %s", first.Code, first.Body.String())
	}
	second := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+oldSHA, "")
	if second.Code != http.StatusOK || provider.diffCalls[oldSHA] != 1 {
		t.Fatalf("cached second = %d, calls = %d", second.Code, provider.diffCalls[oldSHA])
	}

	provider.pr.HeadSHA = newSHA
	moved := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+oldSHA, "")
	if moved.Code != http.StatusOK {
		t.Fatalf("after head move = %d %s", moved.Code, moved.Body.String())
	}
	if provider.diffCalls[oldSHA] != 1 {
		t.Fatalf("diff calls = %d, want cached 1", provider.diffCalls[oldSHA])
	}
}

func TestGetPRCommitDiffEmptyCommit(t *testing.T) {
	sha := testSHA('a')
	provider := &fakeCommitsProvider{
		pr:      github.PR{HeadSHA: sha},
		commits: []github.PRCommit{{SHA: sha, Title: "empty"}},
		diffs:   map[string]string{sha: ""},
	}
	_, handler := newCommitsTestServer(t, provider)

	recorder := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+sha, "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	var got commitDiffResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Files == nil || len(got.Files) != 0 || got.Additions != 0 || got.Deletions != 0 {
		t.Fatalf("response = %+v (body %s)", got, recorder.Body.String())
	}
	if !strings.Contains(recorder.Body.String(), `"files":[]`) {
		t.Fatalf("empty files encoded as null: %s", recorder.Body.String())
	}
}

func TestGetPRCommitDiffRevalidatesRefreshWithETag(t *testing.T) {
	sha := testSHA('a')
	provider := &fakeCommitsProvider{
		pr:      github.PR{HeadSHA: sha},
		commits: []github.PRCommit{{SHA: sha, Title: "one"}},
		diffs:   map[string]string{sha: sampleDiff},
		etags:   map[string]string{sha: `"v1"`},
	}
	_, handler := newCommitsTestServer(t, provider)

	first := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+sha, "")
	if first.Code != http.StatusOK {
		t.Fatalf("first = %d %s", first.Code, first.Body.String())
	}
	if provider.diffCalls[sha] != 1 {
		t.Fatalf("diff calls = %d, want 1", provider.diffCalls[sha])
	}

	// refresh=true revalidates with the cached ETag; the 304 keeps the body.
	refreshed := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+sha+"?refresh=true", "")
	if refreshed.Code != http.StatusOK {
		t.Fatalf("refreshed = %d %s", refreshed.Code, refreshed.Body.String())
	}
	var got commitDiffResponse
	if err := json.Unmarshal(refreshed.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.SHA != sha || len(got.Files) != 1 || got.Additions != 1 || got.Files[0].Path != "src/app.test.ts" {
		t.Fatalf("refreshed response = %+v", got)
	}
	if provider.diffCalls[sha] != 2 {
		t.Fatalf("diff calls = %d, want 2", provider.diffCalls[sha])
	}
	gotEtags := provider.etagCalls[sha]
	if len(gotEtags) != 2 || gotEtags[0] != "" || gotEtags[1] != `"v1"` {
		t.Fatalf("if-none-match etags = %q, want [empty, \"v1\"]", gotEtags)
	}
}

func TestGetPRDiffRevalidatesStaleCacheWithETag(t *testing.T) {
	sha := testSHA('a')
	provider := &fakeCommitsProvider{
		pr:         github.PR{HeadSHA: sha},
		prDiffBody: sampleDiff,
		prDiffETag: `"v1"`,
	}
	server, handler := newCommitsTestServer(t, provider)
	key, err := cache.Key("github", "diff", prVars{Owner: "acme", Repo: "web", Number: 42})
	if err != nil {
		t.Fatal(err)
	}
	if err := server.cache.Put(key, cache.Entry{
		Body:      encodeRawDiff([]byte(sampleDiff)),
		ETag:      `"v1"`,
		SHA:       sha,
		FetchedAt: time.Now().Add(-time.Hour),
	}); err != nil {
		t.Fatal(err)
	}

	stale := serve(handler, http.MethodGet, "/pr/acme/web/42/diff", "")
	if stale.Code != http.StatusOK {
		t.Fatalf("stale = %d %s", stale.Code, stale.Body.String())
	}
	var got struct {
		HeadSHA string `json:"headSHA"`
		Files   []struct {
			Path string `json:"path"`
		} `json:"files"`
	}
	if err := json.Unmarshal(stale.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != sha || len(got.Files) != 1 || got.Files[0].Path != "src/app.test.ts" {
		t.Fatalf("stale response = %+v (body %s)", got, stale.Body.String())
	}
	if provider.prDiffCalls != 1 {
		t.Fatalf("diff calls = %d, want 1 revalidation", provider.prDiffCalls)
	}
	if len(provider.prDiffEtags) != 1 || provider.prDiffEtags[0] != `"v1"` {
		t.Fatalf("if-none-match etags = %q, want [\"v1\"]", provider.prDiffEtags)
	}
}

func TestGetPRCommitDiffRevalidatesStaleCacheWithETag(t *testing.T) {
	sha := testSHA('a')
	provider := &fakeCommitsProvider{
		pr:      github.PR{HeadSHA: sha},
		commits: []github.PRCommit{{SHA: sha, Title: "one"}},
		diffs:   map[string]string{sha: sampleDiff},
		etags:   map[string]string{sha: `"v1"`},
	}
	server, handler := newCommitsTestServer(t, provider)
	key, err := cache.Key("github", commitDiffRoute, commitVars{Owner: "acme", Repo: "web", SHA: sha})
	if err != nil {
		t.Fatal(err)
	}
	if err := server.cache.Put(key, cache.Entry{
		Body:      encodeRawDiff([]byte(sampleDiff)),
		ETag:      `"v1"`,
		SHA:       sha,
		FetchedAt: time.Now().Add(-time.Hour),
	}); err != nil {
		t.Fatal(err)
	}

	stale := serve(handler, http.MethodGet, "/pr/acme/web/42/commits/"+sha, "")
	if stale.Code != http.StatusOK {
		t.Fatalf("stale = %d %s", stale.Code, stale.Body.String())
	}
	var got commitDiffResponse
	if err := json.Unmarshal(stale.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.SHA != sha || len(got.Files) != 1 || got.Additions != 1 {
		t.Fatalf("stale response = %+v", got)
	}
	if provider.diffCalls[sha] != 1 {
		t.Fatalf("diff calls = %d, want 1 revalidation", provider.diffCalls[sha])
	}
	if gotEtags := provider.etagCalls[sha]; len(gotEtags) != 1 || gotEtags[0] != `"v1"` {
		t.Fatalf("if-none-match etags = %q, want [\"v1\"]", gotEtags)
	}
}
