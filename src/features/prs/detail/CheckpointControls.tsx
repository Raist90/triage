import { Button } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import type { useOwnerReview } from "./useOwnerReview";

export function CheckpointControls({
  review,
}: {
  review: ReturnType<typeof useOwnerReview>;
}) {
  const {
    status,
    comparable,
    useDelta,
    from,
    to,
    fallback,
    error,
    canMark,
    pending,
    canAdvance,
  } = review;
  if (!status) return null;
  return (
    <div className="shrink-0 border-b border-line">
      <div className="flex min-h-[39px] flex-wrap items-center gap-x-3 gap-y-1 px-6 py-1">
        {comparable ? (
          <div
            className="-ml-2 flex items-center gap-1"
            role="group"
            aria-label="Diff scope"
          >
            <Button
              variant="ghost"
              aria-pressed={useDelta}
              onClick={review.showDelta}
              disabled={Boolean(fallback)}
              className={cx("h-7", useDelta && "bg-surface text-accent")}
            >
              Since last review
            </Button>
            <Button
              variant="ghost"
              aria-pressed={!useDelta}
              onClick={review.showFull}
              className={cx("h-7", !useDelta && "bg-surface text-accent")}
            >
              Full PR diff
            </Button>
          </div>
        ) : null}
        {useDelta ? (
          <span className="font-mono text-meta text-fg-muted">
            {from.slice(0, 7)} → {to.slice(0, 7)}
          </span>
        ) : status.status === "current" ? (
          <span className="text-meta text-fg-muted">
            Reviewed <span className="font-mono">{to.slice(0, 7)}</span>
          </span>
        ) : status.status === "unavailable" ? (
          <span className="text-meta text-fg-muted">
            Review checkpoint unavailable
          </span>
        ) : null}
        {status.status === "current" ? (
          <Button
            variant="ghost"
            className="-mr-2 ml-auto h-7"
            disabled={pending}
            onClick={review.undo}
          >
            {pending ? "Undoing…" : "Mark unreviewed"}
          </Button>
        ) : null}
        {status.status === "absent" || status.status === "superseded" ? (
          <div className="mr-[-9px] ml-auto flex flex-wrap items-center justify-end gap-2">
            <Button
              variant={canAdvance ? "ghost" : "outline"}
              className="h-7"
              disabled={!canMark || pending}
              onClick={() => void review.mark(false)}
            >
              {pending ? "Saving…" : "Mark reviewed"}
            </Button>
            {canAdvance ? (
              <Button
                variant="outline"
                className="h-7"
                disabled={!canMark || pending}
                onClick={() => void review.mark(true)}
              >
                Mark reviewed and next
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {fallback ? (
        <p role="status" className="px-6 pb-2 text-meta text-fg-muted">
          {fallback} Showing the full PR diff.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="px-6 pb-2 text-meta text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
