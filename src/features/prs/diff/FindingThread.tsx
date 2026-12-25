import { Sparkles } from "lucide-react";
import { cx } from "../../../lib/cx";
import { formatAgo } from "../../../lib/time";
import type { ReviewFinding, ReviewSeverity } from "../../../lib/types";
import { FindingCategoryTag } from "../review/FindingCategoryTag";
import { useReviewFindings } from "./ReviewFindingsContext";

const SEVERITY_TAG: Record<ReviewSeverity, string> = {
  blocking: "border-danger text-danger",
  warning: "border-transparent text-syn-number",
  nitpick: "border-transparent text-syn-type",
  praise: "border-accent text-accent",
};

const tint: Record<ReviewSeverity, string> = {
  blocking: "bg-danger/5",
  warning: "bg-syn-number/5",
  nitpick: "bg-syn-type/5",
  praise: "bg-accent/5",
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
        "px-3 py-2 font-sans wrap-anywhere",
        tint[finding.severity],
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full border border-transparent text-syn-type">
          <Sparkles className="size-3" aria-hidden />
        </span>
        <span className="text-meta font-medium text-fg-body">
          triage review
        </span>
        <span
          className={cx(
            "inline-flex h-4.5 shrink-0 items-center rounded-sm border px-1 font-mono text-micro",
            SEVERITY_TAG[finding.severity] ??
              "border-transparent text-syn-type",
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

      <h3 className="mt-1 text-ui font-medium text-fg">{finding.title}</h3>
      <p className="mt-1 max-w-[72ch] text-meta leading-4.5 text-fg-muted">
        {finding.claim}
      </p>
      {finding.suggestion ? (
        <p className="mt-1 max-w-[72ch] text-meta leading-4.5 text-fg-body">
          {finding.suggestion}
        </p>
      ) : null}
    </div>
  );
}
