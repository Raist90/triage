package api

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/Raist90/triage/backend/internal/cache"
	"github.com/Raist90/triage/backend/internal/diff"
	"github.com/Raist90/triage/backend/internal/github"
)

// loadDiff returns the raw unified diff for a PR revision. The cache keeps
// one entry per PR and revalidates it by ETag after a head or target change,
// an explicit refresh, or TTL expiry.
func (s *Server) loadDiff(ctx context.Context, owner, repo string, number int, pr github.PR, refresh bool) ([]byte, error) {
	vars := prVars{Owner: owner, Repo: repo, Number: number}

	// Older cache entries were written without verifying the revision.
	key, err := cache.Key("github", "diff-v3", vars)
	if err != nil {
		return nil, err
	}
	expected := revisionFor(pr)
	revision := expected.HeadSHA + ":" + expected.BaseSHA + ":" + expected.BaseBranch

	entry, fresh := s.cache.Get(key, s.cfg.Cache.REST)
	if fresh && !refresh && entry.SHA == revision {
		if body, ok := decodeRawDiff(entry.Body); ok {
			return body, nil
		}
	}

	if entry == nil {
		entry, _ = s.cache.Get(key, 0)
	}

	// A stale entry still supplies a validator, turning an expired diff into a
	// cheap 304 instead of a full download.
	etag := ""
	body := []byte(nil)
	if entry != nil {
		if cached, ok := decodeRawDiff(entry.Body); ok {
			body, etag = cached, entry.ETag
		}
	}
	result, err := s.github.Diff(ctx, owner, repo, number, etag)
	if err != nil {
		return nil, err
	}
	// GitHub serves this diff by PR number, whose head or target may have
	// moved since the original metadata lookup.
	latest, err := s.prMetadata(ctx, owner, repo, number, true)
	if err != nil {
		return nil, err
	}
	if revisionFor(latest) != expected {
		return nil, errorf(http.StatusConflict, codeConflict, "The pull request changed while loading the diff.")
	}
	if !result.NotModified {
		body = result.Body
	}
	if err := s.cache.Put(key, cache.Entry{Body: encodeRawDiff(body), ETag: result.ETag, SHA: revision}); err != nil {
		s.logger.Warn("cache write failed", "err", err)
	}
	return body, nil
}

// buildDiffResponse parses the unified diff, runs the sem CLI for semantic
// annotations only when semantic is requested, and ranks the files for review.
func buildDiffResponse(ctx context.Context, body []byte, sha string, semantic bool) diff.Response {
	files := diff.Parse(body)
	var report diff.Report
	var available bool
	if semantic {
		report, available = diff.Semantic(ctx, body)
	}
	for index := range files {
		files[index].Kinds = diff.Kinds(files[index].Path)
		files[index].Semantic = report.Changes[files[index].Path]
		if !files[index].Binary {
			files[index].Hunks = diff.BuildHunksFor(files[index].Path, files[index].Patch)
			diff.Highlight(files[index].Path, files[index].Hunks)
		}
	}
	diff.Prioritize(files)
	response := diff.Response{
		HeadSHA:           sha,
		Files:             files,
		SemanticAvailable: available,
		Complexity:        diff.ComplexityFor(files),
		Walkthrough:       diff.BuildWalkthrough(files),
	}
	if available {
		summary := report.Summary
		response.SemanticSummary = &summary
	}
	return response
}

// encodeRawDiff stores a non-JSON diff as a JSON string so the cache entry
// stays valid JSON. decodeRawDiff is the inverse.
func encodeRawDiff(body []byte) json.RawMessage {
	encoded, err := json.Marshal(string(body))
	if err != nil {
		return nil
	}
	return encoded
}

func decodeRawDiff(raw json.RawMessage) ([]byte, bool) {
	if len(raw) == 0 {
		return nil, false
	}
	var body string
	if err := json.Unmarshal(raw, &body); err != nil {
		return nil, false
	}
	return []byte(body), true
}
