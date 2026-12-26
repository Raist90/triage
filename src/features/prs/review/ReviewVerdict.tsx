import { ShieldCheck, TriangleAlert } from "lucide-react";
import { cx } from "../../../lib/cx";
import type { ReviewDocument } from "../../../lib/types";
export function ReviewVerdict({ review }: { review: ReviewDocument }) {
  const { safeToMerge, summary, overridden } = review.verdict;
  return (
    <div>
      <span
        className={cx(
          "flex items-center gap-2 text-prose font-semibold",
          safeToMerge ? "text-accent" : "text-danger",
        )}
      >
        {safeToMerge ? (
          <ShieldCheck className="size-4" aria-hidden />
        ) : (
          <TriangleAlert className="size-4" aria-hidden />
        )}
        {safeToMerge ? "Safe to merge" : "Needs work"}
      </span>

      {summary ? (
        <p className="mt-2 text-ui leading-5 text-fg-body">{summary}</p>
      ) : null}
      {overridden ? (
        <p className="mt-1 text-meta text-fg-faint">
          {safeToMerge
            ? "Verdict corrected: an empty review with nothing blocking is safe to merge."
            : "Verdict corrected: a blocking finding cannot be safe to merge."}
        </p>
      ) : null}
    </div>
  );
}
