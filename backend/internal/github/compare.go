package github

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
)

// Comparison is the first page of the immutable SHA comparison. GitHub only
// includes changed files on that page and caps them at 300.
type Comparison struct {
	Status    string `json:"status"`
	AheadBy   int    `json:"ahead_by"`
	BehindBy  int    `json:"behind_by"`
	MergeBase struct {
		SHA string `json:"sha"`
	} `json:"merge_base_commit"`
	Files *[]ComparedFile `json:"files"`
}

type ComparedFile struct {
	Path      string `json:"filename"`
	OldPath   string `json:"previous_filename"`
	Status    string `json:"status"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
	Patch     string `json:"patch"`
}

func (c *Client) Compare(ctx context.Context, owner, repo, from, to, etag string) (Comparison, string, bool, error) {
	path := fmt.Sprintf("/repos/%s/%s/compare/%s...%s?per_page=1&page=1",
		url.PathEscape(owner), url.PathEscape(repo), url.PathEscape(from), url.PathEscape(to))
	var result Comparison
	validator, unchanged, err := c.doJSONWithETag(ctx, http.MethodGet, path, nil, &result, etag)
	return result, validator, unchanged, err
}
