import { Sparkles } from "lucide-react";
import { cx } from "../../../lib/cx";
import { formatAgo } from "../../../lib/time";
import type { ReviewFinding, ReviewSeverity } from "../../../lib/types";
import { FindingCategoryTag } from "../review/FindingCategoryTag";
import { useReviewFindings } from "./ReviewFindingsContext";

const SEVERITY_TAG: Record<ReviewSeverity, string> = {
  blocking: "text-danger",
  warning: "text-syn-number",
  nitpick: "text-syn-type",
  praise: "text-accent",
};

/**
 * One review finding rendered under the line it cites.
 */
export function FindingThread({ finding }: { finding: ReviewFinding }) {
  const { artifact } = useReviewFindings();
  const when = artifact ? formatAgo(artifact.createdAt) : "";

  return (
    <div
      data-finding-id={finding.id}
      className={cx(
        "px-4 py-3.5 font-sans wrap-anywhere",
        finding.severity === "blocking"
          ? "bg-blocking-thread"
          : finding.severity === "warning"
            ? "bg-warning-thread"
            : "bg-surface",
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full border border-line text-fg-faint">
          <Sparkles className="size-3" aria-hidden />
        </span>
        <span className="text-meta font-medium text-fg-body">
          triage review
        </span>
        <span
          className={cx(
            "shrink-0 text-micro capitalize",
            SEVERITY_TAG[finding.severity] ?? "text-fg-muted",
          )}
        >
          {finding.severity}
        </span>
        <FindingCategoryTag category={finding.category} variant="thread" />
        {finding.anchored ? null : (
          <span className="shrink-0 text-micro text-fg-faint">
            no exact line
          </span>
        )}
        {when ? (
          <span className="ml-auto shrink-0 font-mono text-micro text-fg-faint">
            {when}
          </span>
        ) : null}
      </div>

      <h3 className="mt-1.5 text-ui font-medium text-fg">{finding.title}</h3>
      <p className="mt-1 max-w-[72ch] text-ui leading-5 text-fg-muted">
        {finding.claim}
      </p>
      {finding.suggestion ? (
        <p className="mt-1 max-w-[72ch] text-ui leading-5 text-fg-body">
          {finding.suggestion}
        </p>
      ) : null}
    </div>
  );
}
