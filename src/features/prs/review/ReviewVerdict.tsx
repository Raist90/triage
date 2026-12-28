import { ShieldCheck, TriangleAlert } from "lucide-react";
import { cx } from "../../../lib/cx";
import type { ReviewDocument } from "../../../lib/types";
export function ReviewVerdict({ review }: { review: ReviewDocument }) {
  const { safeToMerge, summary, overridden } = review.verdict;
  return (
    <div
      className={cx(
        "surface-in rounded-panel verdict p-3",
        safeToMerge ? "text-accent" : "text-danger",
      )}
    >
      <span className="flex items-center gap-2.5 font-display text-lead font-semibold tracking-[-0.02em]">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-current/10">
          {safeToMerge ? (
            <ShieldCheck className="size-4.5" aria-hidden />
          ) : (
            <TriangleAlert className="size-4.5" aria-hidden />
          )}
        </span>
        {safeToMerge ? "Safe to merge" : "Needs work"}
      </span>

      {summary ? (
        <p className="mt-2 text-prose text-fg-body">{summary}</p>
      ) : null}
      {overridden ? (
        <p className="mt-2 text-meta text-fg-muted">
          {safeToMerge
            ? "Verdict corrected: an empty review with nothing blocking is safe to merge."
            : "Verdict corrected: a blocking finding cannot be safe to merge."}
        </p>
      ) : null}
    </div>
  );
}
