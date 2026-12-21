import { cx } from "../../../lib/cx";
import type {
  ActionArtifact,
  InlineComment,
  PR,
  ReviewFinding,
} from "../../../lib/types";
import { ConversationSection } from "./ConversationSection";
import { ExplainSection } from "./ExplainSection";
import { ReviewPanel } from "./ReviewPanel";
import { ReviewSection } from "./ReviewSection";
import type { FindingDismissalController } from "./useFindingDismissal";

/**
 * The fixed 300px column: review state and index, conversation and explanation.
 * Harnesses run reviews and explanations; the bar only displays artifacts.
 */
export function ReviewBar({
  pr,
  reviewArtifact,
  previousReviews,
  explainArtifact,
  reviewStale,
  explainStale,
  reviewLoading,
  reviewError,
  explainLoading,
  explainError,
  onRetryReview,
  onRetryExplain,
  onFocusFinding,
  inlineComments,
  onFocusComment,
  dismissal,
  open,
}: {
  pr: PR;
  reviewArtifact: ActionArtifact | undefined;
  previousReviews: ActionArtifact[] | undefined;
  explainArtifact: ActionArtifact | undefined;
  reviewStale: boolean;
  explainStale: boolean;
  reviewLoading: boolean;
  reviewError: string | null;
  explainLoading: boolean;
  explainError: string | null;
  onRetryReview: () => void;
  onRetryExplain: () => void;
  onFocusFinding: (finding: ReviewFinding) => void;
  /** Submitted and pending review comments, newest source of truth. */
  inlineComments: InlineComment[];
  onFocusComment: (comment: InlineComment) => void;
  /** Dismiss or restore a finding on the current-head review artifact. */
  dismissal: FindingDismissalController;
  /** Below the wide breakpoint: hidden unless the detail bar toggled it. */
  open: boolean;
}) {
  const comments = pr.comments ?? [];

  return (
    <aside
      aria-label="Review bar"
      className={cx(
        "min-h-0 flex-col border-line bg-canvas/95 wide:border-l",
        open ? "flex" : "hidden wide:flex",
      )}
    >
      <ReviewPanel />
      <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto px-4 *:py-3">
        <ReviewSection
          pr={pr}
          artifact={reviewArtifact}
          previousReviews={previousReviews}
          stale={reviewStale}
          loading={reviewLoading}
          error={reviewError}
          onRetry={onRetryReview}
          comments={inlineComments}
          onFocusFinding={onFocusFinding}
          dismissal={dismissal}
        />
        <ConversationSection
          comments={comments}
          inline={inlineComments}
          onFocusComment={onFocusComment}
        />
        <ExplainSection
          artifact={explainArtifact}
          stale={explainStale}
          loading={explainLoading}
          error={explainError}
          onRetry={onRetryExplain}
        />
      </div>
    </aside>
  );
}
