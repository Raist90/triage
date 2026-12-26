import { Button } from "../../../components/ui";
import { usePRDetail } from "./PRDetailContext";

/** One review form: request changes, or comment without a verdict. */
export function ReviewPanel({ count }: { count: number }) {
  const { review } = usePRDetail();
  if (!review.open) {
    // An approval can fail with the panel shut; the error still has to show.
    return review.error ? (
      <div role="alert" className="shrink-0 px-3.5 py-2 text-meta text-danger">
        {review.error}
      </div>
    ) : null;
  }

  const hasComment = review.comment.trim() !== "";

  return (
    <section
      id="review-panel"
      aria-label="Write a review"
      className="shrink-0 px-3.5 py-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
        <label htmlFor="review-comment" className="text-ui font-medium">
          Draft review
        </label>
        {count > 0 && (
          <span className="text-meta text-fg-muted">
            {count} inline {count === 1 ? "comment" : "comments"}
          </span>
        )}
      </div>
      <textarea
        id="review-comment"
        value={review.comment}
        onChange={(event) => review.setComment(event.target.value)}
        rows={3}
        autoFocus
        placeholder="Add a review summary…"
        className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 text-prose text-fg placeholder:text-fg-faint"
      />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          onClick={() => review.submit("REQUEST_CHANGES")}
          disabled={review.pending || !hasComment}
          title="Submit a review that blocks merging until addressed"
        >
          {review.submitting === "REQUEST_CHANGES"
            ? "Submitting…"
            : "Request changes"}
        </Button>
        <Button
          variant="outline"
          onClick={() => review.submit("COMMENT")}
          disabled={review.pending || !hasComment}
        >
          {review.submitting === "COMMENT" ? "Submitting…" : "Comment"}
        </Button>
        <Button
          variant="ghost"
          onClick={review.closePanel}
          disabled={review.pending}
          className="ml-auto"
        >
          Cancel
        </Button>
      </div>

      {review.error ? (
        <p role="alert" className="mt-2 text-meta text-danger">
          {review.error}
        </p>
      ) : null}
    </section>
  );
}
