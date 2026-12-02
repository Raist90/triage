package github

import "testing"

func TestToPRConversationEntries(t *testing.T) {
	var node prNode
	node.Number = 7
	node.CreatedAt = "2026-11-01T10:00:00Z"
	node.Comments.Nodes = []commentNode{{Body: "first", CreatedAt: "2026-11-01T10:00:00Z"}}
	node.Comments.Nodes[0].Author.Login = "ana"

	node.Reviews.Nodes = []reviewNode{
		{Body: "", State: "PENDING", CreatedAt: "2026-11-01T11:00:00Z"},
		{Body: "", State: "COMMENTED", CreatedAt: "2026-11-01T12:00:00Z"},
		{Body: "Looks good", State: "APPROVED", CreatedAt: "2026-11-02T09:00:00Z"},
		{Body: "", State: "CHANGES_REQUESTED", CreatedAt: "2026-11-02T10:00:00Z"},
	}
	for i := range node.Reviews.Nodes {
		node.Reviews.Nodes[i].Author.Login = "bo"
	}

	thread := reviewThread{}
	node.ReviewThreads.Nodes = append(node.ReviewThreads.Nodes, thread)

	pr := node.toPR()

	if pr.CreatedAt != node.CreatedAt {
		t.Fatalf("createdAt = %q, want %q", pr.CreatedAt, node.CreatedAt)
	}
	if len(pr.Comments) != 3 {
		t.Fatalf("comments = %d, want 3: %+v", len(pr.Comments), pr.Comments)
	}

	verdicts := pr.Comments[1:]
	if verdicts[0].State != "approved" || verdicts[0].Kind != "verdict" {
		t.Errorf("first verdict = %+v, want approved", verdicts[0])
	}
	if verdicts[1].State != "changes_requested" {
		t.Errorf("second verdict = %+v, want changes_requested", verdicts[1])
	}
	if verdicts[1].Body != "" {
		t.Errorf("verdict body = %q, want empty", verdicts[1].Body)
	}
	for _, comment := range pr.Comments {
		if comment.Kind == "review" {
			t.Fatalf("inline review threads must arrive on the comment route: %+v", comment)
		}
	}
}

func TestToPRPendingReviewUsesDedicatedSelection(t *testing.T) {
	var node prNode
	if node.toPR().PendingReview {
		t.Fatal("PendingReview default = true, want false")
	}

	// The unfiltered reviews page can omit a busy PR's draft; only the
	// states:[PENDING] selection decides the flag.
	node.PendingReviews.Nodes = []reviewStateNode{{State: "PENDING"}}
	if !node.toPR().PendingReview {
		t.Fatal("PendingReview = false, want true from reviews(states: [PENDING])")
	}
}
