package github

import (
	"context"
	"errors"
	"strings"

	"github.com/Raist90/triage/backend/internal/gql"
)

// GetPR fetches one PR's metadata and description.
func (c *Client) GetPR(ctx context.Context, owner, repo string, number int) (PR, error) {
	if !c.Configured() {
		return PR{}, &gql.APIError{Message: "GitHub is not configured"}
	}

	vars := struct {
		Owner  string `json:"owner"`
		Name   string `json:"name"`
		Number int    `json:"number"`
	}{Owner: owner, Name: repo, Number: number}

	var data struct {
		Viewer struct {
			Login string `json:"login"`
		} `json:"viewer"`
		Repository struct {
			PullRequest *prNode `json:"pullRequest"`
		} `json:"repository"`
	}
	if err := c.gql.Do(ctx, detailQuery, vars, &data); err != nil {
		var apiErr *gql.APIError
		if errors.As(err, &apiErr) {
			for _, fieldErr := range apiErr.Errors {
				if fieldErr.Type == "NOT_FOUND" {
					return PR{}, &gql.APIError{Status: 404, Message: "pull request not found"}
				}
			}
		}
		return PR{}, err
	}
	if data.Repository.PullRequest == nil {
		return PR{}, &gql.APIError{Status: 404, Message: "pull request not found"}
	}
	pr := data.Repository.PullRequest.toPR()
	if pr.State == "open" && pr.BaseBranch != "" && pr.BaseBranch != pr.DefaultBranch {
		for _, target := range data.Repository.PullRequest.BaseRef.AssociatedPullRequests.Nodes {
			repo := target.Repository.NameWithOwner
			if repo == "" || target.Number <= 0 || (target.Number == pr.Number && strings.EqualFold(repo, pr.Repo)) {
				continue
			}
			pr.LinkedPRs = append(pr.LinkedPRs, LinkedPR{Repo: repo, Number: target.Number, Title: target.Title})
		}
	}
	pr.ViewerLogin = data.Viewer.Login
	pr.ViewerCanApprove = !strings.EqualFold(pr.Author, data.Viewer.Login)
	return pr, nil
}

// prNode mirrors the GraphQL selection shared by list and detail queries.
type prNode struct {
	Typename         string `json:"__typename"`
	Number           int    `json:"number"`
	Title            string `json:"title"`
	URL              string `json:"url"`
	Body             string `json:"body"`
	State            string `json:"state"`
	IsDraft          bool   `json:"isDraft"`
	Mergeable        string `json:"mergeable"`
	MergeStateStatus string `json:"mergeStateStatus"`
	HeadRefName      string `json:"headRefName"`
	HeadRefOid       string `json:"headRefOid"`
	BaseRefOid       string `json:"baseRefOid"`
	BaseRefName      string `json:"baseRefName"`
	BaseRef          struct {
		AssociatedPullRequests struct {
			Nodes []struct {
				Number     int    `json:"number"`
				Title      string `json:"title"`
				Repository struct {
					NameWithOwner string `json:"nameWithOwner"`
				} `json:"repository"`
			} `json:"nodes"`
		} `json:"associatedPullRequests"`
	} `json:"baseRef"`
	ReviewDecision     string `json:"reviewDecision"`
	ViewerLatestReview struct {
		State string `json:"state"`
	} `json:"viewerLatestReview"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
	MergedAt  string `json:"mergedAt"`
	MergedBy  struct {
		Login string `json:"login"`
	} `json:"mergedBy"`
	MergeCommit struct {
		Oid string `json:"oid"`
	} `json:"mergeCommit"`
	Additions      int `json:"additions"`
	Deletions      int `json:"deletions"`
	ChangedFiles   int `json:"changedFiles"`
	HeadRepository struct {
		NameWithOwner string `json:"nameWithOwner"`
	} `json:"headRepository"`
	Author struct {
		AvatarURL string `json:"avatarUrl"`
		Login     string `json:"login"`
	} `json:"author"`
	Repository struct {
		NameWithOwner      string `json:"nameWithOwner"`
		SquashMergeAllowed bool   `json:"squashMergeAllowed"`
		DefaultBranchRef   struct {
			Name string `json:"name"`
		} `json:"defaultBranchRef"`
	} `json:"repository"`
	Commits struct {
		TotalCount int `json:"totalCount"`
		Nodes      []struct {
			Commit struct {
				StatusCheckRollup *struct {
					State string `json:"state"`
				} `json:"statusCheckRollup"`
			} `json:"commit"`
		} `json:"nodes"`
	} `json:"commits"`
	ReviewRequests struct {
		Nodes []struct {
			RequestedReviewer struct {
				Login string `json:"login"`
			} `json:"requestedReviewer"`
		} `json:"nodes"`
	} `json:"reviewRequests"`
	Comments struct {
		Nodes []commentNode `json:"nodes"`
	} `json:"comments"`
	Reviews struct {
		Nodes []reviewNode `json:"nodes"`
	} `json:"reviews"`
	// PendingReviews is a dedicated states:[PENDING] page, separate from the
	// unfiltered reviews page above: a busy PR can push its newest draft review
	// past that page's limit.
	PendingReviews struct {
		Nodes []reviewStateNode `json:"nodes"`
	} `json:"pendingReviews"`
	ReviewThreads struct {
		Nodes []reviewThread `json:"nodes"`
	} `json:"reviewThreads"`
}

// reviewThread is the only review-thread field the detail header consumes.
type reviewThread struct {
	IsResolved bool `json:"isResolved"`
}

// reviewStateNode is the single field the pending-review selection decodes.
type reviewStateNode struct {
	State string `json:"state"`
}

type commentNode struct {
	Body      string `json:"body"`
	CreatedAt string `json:"createdAt"`
	Author    struct {
		Login string `json:"login"`
	} `json:"author"`
}

type reviewNode struct {
	Body      string `json:"body"`
	State     string `json:"state"`
	CreatedAt string `json:"createdAt"`
	Author    struct {
		Login string `json:"login"`
	} `json:"author"`
}

func (n prNode) toPR() PR {
	check := statusNone
	if len(n.Commits.Nodes) > 0 {
		rollup := n.Commits.Nodes[0].Commit.StatusCheckRollup
		if rollup != nil && rollup.State != "" {
			check = strings.ToLower(rollup.State)
		}
	}

	review := reviewNone
	if n.ReviewDecision != "" {
		review = strings.ToLower(n.ReviewDecision)
	}

	comments := make([]Comment, 0, len(n.Comments.Nodes))
	for _, comment := range n.Comments.Nodes {
		comments = append(comments, comment.toComment("comment"))
	}
	pending := len(n.PendingReviews.Nodes) > 0
	for _, review := range n.Reviews.Nodes {
		state := strings.ToLower(review.State)
		// Pending reviews are private drafts that arrive from the dedicated
		// pendingReviews selection; empty COMMENTED reviews are just the batch
		// that carries inline comments, which arrive on their own.
		if review.State == "PENDING" {
			continue
		}
		if review.State == "COMMENTED" && review.Body == "" {
			continue
		}
		comments = append(comments, Comment{
			Author:    review.Author.Login,
			Body:      review.Body,
			CreatedAt: review.CreatedAt,
			Kind:      "verdict",
			State:     state,
		})
	}
	// Inline review comments (including a pending draft's) come from the REST
	// comment list, which carries their ids. They are not duplicated here.

	return PR{
		Number:             n.Number,
		Title:              n.Title,
		URL:                n.URL,
		Author:             n.Author.Login,
		AuthorAvatarURL:    n.Author.AvatarURL,
		Repo:               n.Repository.NameWithOwner,
		HeadSHA:            n.HeadRefOid,
		Branch:             n.HeadRefName,
		HeadRepo:           n.HeadRepository.NameWithOwner,
		BaseBranch:         n.BaseRefName,
		DefaultBranch:      n.Repository.DefaultBranchRef.Name,
		BaseSHA:            n.BaseRefOid,
		CheckStatus:        check,
		ReviewState:        review,
		ViewerReview:       normalizeReviewState(n.ViewerLatestReview.State),
		PendingReview:      pending,
		State:              strings.ToLower(n.State),
		Description:        n.Body,
		Additions:          n.Additions,
		Deletions:          n.Deletions,
		ChangedFiles:       n.ChangedFiles,
		CommitCount:        n.Commits.TotalCount,
		CreatedAt:          n.CreatedAt,
		UpdatedAt:          n.UpdatedAt,
		MergedAt:           n.MergedAt,
		MergedBy:           n.MergedBy.Login,
		MergeCommitSHA:     n.MergeCommit.Oid,
		IsDraft:            n.IsDraft,
		Mergeable:          strings.ToLower(n.Mergeable),
		MergeStateStatus:   strings.ToLower(n.MergeStateStatus),
		SquashMergeAllowed: n.Repository.SquashMergeAllowed,
		Comments:           comments,
		UnresolvedThreads:  n.unresolvedThreads(),
	}
}

// requestedViewer reports whether the viewer is one of the requested user
// reviewers. Team requests are invisible here by design.
func (n prNode) requestedViewer(login string) bool {
	if login == "" {
		return false
	}
	for _, request := range n.ReviewRequests.Nodes {
		if strings.EqualFold(request.RequestedReviewer.Login, login) {
			return true
		}
	}
	return false
}

func (n prNode) unresolvedThreads() int {
	count := 0
	for _, thread := range n.ReviewThreads.Nodes {
		if !thread.IsResolved {
			count++
		}
	}
	return count
}

// normalizeReviewState maps GitHub's uppercase review enum to the lowercase
// contract; no review becomes "none".
func normalizeReviewState(state string) string {
	if state == "" {
		return reviewNone
	}
	return strings.ToLower(state)
}

func (c commentNode) toComment(kind string) Comment {
	return Comment{
		Author:    c.Author.Login,
		Body:      c.Body,
		CreatedAt: c.CreatedAt,
		Kind:      kind,
	}
}
