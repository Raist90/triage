import { cx } from "../../../lib/cx";
import type {
  ActionArtifact,
  InlineComment,
  PR,
  ReviewFinding,
} from "../../../lib/types";
import { ConversationSection } from "./ConversationSection";
import { PublishDraft } from "../review/PublishDraft";
import { usePRDetail } from "./PRDetailContext";
import { useLayoutEffect, useRef, useState } from "react";
import { canReview } from "./useReview";
import { ReviewPanel } from "./ReviewPanel";
import { ReviewSection } from "./ReviewSection";

export function ReviewBar({
  pr,
  reviewArtifact,
  previousReviews,
  reviewStale,
  reviewLoading,
  reviewError,
  onRetryReview,
  onFocusFinding,
  inlineComments,
  onFocusComment,
  open,
}: {
  pr: PR;
  reviewArtifact: ActionArtifact | undefined;
  previousReviews: ActionArtifact[] | undefined;
  reviewStale: boolean;
  reviewLoading: boolean;
  reviewError: string | null;
  onRetryReview: () => void;
  onFocusFinding: (finding: ReviewFinding) => void;
  /** Submitted and pending review comments, newest source of truth. */
  inlineComments: InlineComment[];
  onFocusComment: (comment: InlineComment) => void;
  /** Open state from the detail bar's Review toggle; mounted either way. */
  open: boolean;
}) {
  const { review } = usePRDetail();
  const [publishedCount, setPublishedCount] = useState<number | null>(null);
  if (!review.open && publishedCount !== null) setPublishedCount(null);
  const aside = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (open && review.open && aside.current) {
      aside.current.scrollTop = 0;
      aside.current.querySelector("textarea")?.focus({ preventScroll: true });
    }
  }, [open, review.open]);
  const current = reviewStale ? undefined : reviewArtifact?.review;
  const comments = pr.comments ?? [];

  return (
    <aside
      ref={aside}
      aria-label="Review bar"
      className={cx(
        "absolute top-0 right-0 z-20 mt-1 mr-2.5 max-h-[calc(100%-14px)] w-[min(340px,100%-20px)] shrink-0 self-start overflow-y-auto overscroll-contain rounded-xl border border-line/75 bg-raised shadow-[-12px_0_32px_var(--color-canvas)] wide:static wide:z-auto wide:w-[clamp(286px,23vw,350px)] wide:shadow-none",
        open ? "review-in" : "hidden",
      )}
    >
      {pr.state === "open" && (
        <ReviewPanel
          count={
            publishedCount ??
            inlineComments.filter((comment) => comment.pending).length
          }
        />
      )}
      <ReviewSection
        pr={pr}
        artifact={reviewArtifact}
        previousReviews={previousReviews}
        current={current}
        stale={reviewStale}
        loading={reviewLoading}
        error={reviewError}
        onRetry={onRetryReview}
        onFocusFinding={onFocusFinding}
      />
      <ConversationSection
        comments={comments}
        inline={inlineComments}
        onFocusComment={onFocusComment}
      />
      {pr.state === "open" && current && !review.open && (
        <PublishDraft
          repo={pr.repo}
          number={pr.number}
          findings={current.findings}
          comments={inlineComments}
          pending={pr.pendingReview === true}
          onPublished={(count) => {
            if (canReview(pr)) {
              setPublishedCount(count);
              review.openPanel();
            }
          }}
        />
      )}
    </aside>
  );
}
