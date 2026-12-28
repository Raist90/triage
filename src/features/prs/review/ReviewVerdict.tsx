import { severityDots } from "./findingLayout";
import { ShieldCheck, TriangleAlert } from "lucide-react";
import { cx } from "../../../lib/cx";
import { REVIEW_SEVERITY_ORDER, type ReviewDocument } from "../../../lib/types";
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
      {review.findings.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-meta text-fg-body">
          {REVIEW_SEVERITY_ORDER.map((severity) => {
            const count = review.findings.filter(
              (f) => f.severity === severity,
            ).length;
            if (!count) return null;
            const plural =
              count > 1 && (severity === "warning" || severity === "nitpick");
            return (
              <span key={severity} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cx(
                    "size-1.5 rounded-full",
                    severityDots[severity],
                  )}
                />
                {count} {severity}
                {plural ? "s" : ""}
              </span>
            );
          })}
        </div>
      )}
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
