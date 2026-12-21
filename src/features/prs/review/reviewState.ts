import type {
  InlineComment,
  ReviewDocument,
  ReviewFinding,
} from "../../../lib/types";

type Verdict = ReviewDocument["verdict"];

/** Findings the user has not dismissed for this review head. */
export function activeFindings(findings: ReviewFinding[]): ReviewFinding[] {
  return findings.filter((finding) => !finding.dismissed);
}

/** Findings the user dismissed for this review head. */
export function dismissedFindings(findings: ReviewFinding[]): ReviewFinding[] {
  return findings.filter((finding) => finding.dismissed);
}

/**
 * A live inline comment that owns the finding. An outdated comment no longer
 * anchors to the current diff, so it does not block dismissal or publishing.
 */
export function liveFindingComment(
  comments: InlineComment[],
  findingID: string,
): InlineComment | undefined {
  return comments.find(
    (comment) => comment.findingID === findingID && !comment.outdated,
  );
}

/** Title for a Dismiss control whose finding already has a live comment. */
export function publishedFindingTitle(comment: InlineComment): string {
  if (comment.pending) {
    return "Already in a pending review draft on GitHub";
  }
  return comment.author
    ? `Already published in an inline comment by @${comment.author}`
    : "Already published in an inline comment on this line";
}

/**
 * The one rule that lets dismissing findings change the verdict: an unsafe
 * stored verdict, at least one dismissed blocking finding, and no active
 * blocking finding left. backend/internal/review/types.go mirrors it.
 */
function dismissedLastBlocking(review: ReviewDocument): boolean {
  if (review.verdict.safeToMerge) return false;
  let dismissedBlocking = false;
  for (const finding of review.findings) {
    if (finding.severity !== "blocking") continue;
    if (!finding.dismissed) return false;
    dismissedBlocking = true;
  }
  return dismissedBlocking;
}

/**
 * The stored verdict unless dismissing the last blocking finding clears an
 * unsafe call. Overridden is preserved; callers detect a change by comparing
 * with review.verdict.
 */
export function effectiveVerdict(review: ReviewDocument): Verdict {
  if (!dismissedLastBlocking(review)) return review.verdict;
  return { ...review.verdict, safeToMerge: true };
}

/** Findings that publishing sends to GitHub: active and not praise. */
export function publishableFindings(
  findings: ReviewFinding[],
): ReviewFinding[] {
  return findings.filter(
    (finding) => !finding.dismissed && finding.severity !== "praise",
  );
}
