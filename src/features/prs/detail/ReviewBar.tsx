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
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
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
        />
        <div className="mt-3 border-t border-line" />
        <div className="mt-3">
          <ConversationSection
            comments={comments}
            inline={inlineComments}
            onFocusComment={onFocusComment}
          />
        </div>
        <div className="mt-3 border-t border-line" />
        <div className="mt-3">
          <ExplainSection
            artifact={explainArtifact}
            stale={explainStale}
            loading={explainLoading}
            error={explainError}
            onRetry={onRetryExplain}
          />
        </div>
      </div>
    </aside>
  );
}
