import { ShieldCheck, TriangleAlert } from "lucide-react";
import { cx } from "../../../lib/cx";
import {
  REVIEW_CATEGORY_ORDER,
  REVIEW_SEVERITY_ORDER,
  type ReviewCategory,
  type ReviewDocument,
  type ReviewFinding,
  type ReviewSeverity,
} from "../../../lib/types";

/** "3 blocking", "1 warning", "2 nitpicks". */
function countLabel(severity: ReviewSeverity, count: number): string {
  switch (severity) {
    case "warning":
      return `${count} ${count === 1 ? "warning" : "warnings"}`;
    case "nitpick":
      return `${count} ${count === 1 ? "nitpick" : "nitpicks"}`;
    default:
      return `${count} ${severity}`;
  }
}

function countSeverities(
  findings: ReviewDocument["findings"],
): Record<ReviewSeverity, number> {
  const counts: Record<ReviewSeverity, number> = {
    blocking: 0,
    warning: 0,
    nitpick: 0,
    praise: 0,
  };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}

function countCategories(
  findings: ReviewDocument["findings"],
): Record<ReviewCategory, number> {
  const counts: Record<ReviewCategory, number> = {
    security: 0,
    correctness: 0,
    design: 0,
    architecture: 0,
    conventions: 0,
    tests: 0,
  };
  for (const finding of findings) counts[finding.category] += 1;
  return counts;
}

const SEVERITY_BAR: Record<ReviewSeverity, string> = {
  blocking: "bg-danger",
  warning: "bg-fg-muted",
  nitpick: "bg-fg-faint",
  praise: "bg-accent",
};

/**
 * Verdict banner: the effective server verdict is the headline, the active
 * severity mix is one proportional strip under it, and the summary is prose.
 * Active findings drive the counts; dismissing the last blocking finding
 * changes the verdict and says so instead of the overridden note.
 */
export function ReviewVerdict({
  review,
  findings,
  verdict,
}: {
  review: ReviewDocument;
  findings: ReviewFinding[];
  verdict: ReviewDocument["verdict"];
}) {
  const { safeToMerge, summary, overridden } = verdict;
  const changed = safeToMerge !== review.verdict.safeToMerge;
  const counts = countSeverities(findings);
  const total = findings.length;
  const parts = REVIEW_SEVERITY_ORDER.filter(
    (severity) => counts[severity] > 0,
  ).map((severity) => countLabel(severity, counts[severity]));
  const categoryCounts = countCategories(findings);
  const categories = REVIEW_CATEGORY_ORDER.filter(
    (category) => categoryCounts[category] > 0,
  );

  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span
          className={cx(
            "flex items-center gap-2 text-lead font-medium",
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
        {parts.length > 0 ? (
          <span className="font-mono text-meta text-fg-faint tabular-nums">
            {parts.join(" · ")}
          </span>
        ) : null}
      </div>

      {categories.length > 0 ? (
        <div className="mt-1 flex flex-wrap items-center gap-x-1 font-mono text-meta text-fg-faint tabular-nums">
          {categories.map((category, index) => (
            <span
              key={category}
              className={cx(
                "inline-flex items-center gap-1",
                category === "security" && "text-fg-body",
              )}
            >
              {index > 0 ? <span aria-hidden="true">·</span> : null}
              {categoryCounts[category]} {category}
            </span>
          ))}
        </div>
      ) : null}

      {total > 0 ? (
        <div aria-hidden="true" className="mt-3 flex h-1 gap-1">
          {REVIEW_SEVERITY_ORDER.map((severity) =>
            counts[severity] > 0 ? (
              <span
                key={severity}
                style={{ flexGrow: counts[severity] }}
                className={cx("h-1 rounded-full", SEVERITY_BAR[severity])}
              />
            ) : null,
          )}
        </div>
      ) : null}

      {summary ? (
        <p className="mt-3 max-w-[68ch] text-prose text-fg-body">{summary}</p>
      ) : null}

      {changed ? (
        <p className="mt-1 text-meta text-fg-faint">
          Verdict changed: a blocking finding was dismissed.
        </p>
      ) : overridden ? (
        <p className="mt-1 text-meta text-fg-faint">
          {safeToMerge
            ? "Verdict corrected: an empty review with nothing blocking is safe to merge."
            : "Verdict corrected: a blocking finding cannot be safe to merge."}
        </p>
      ) : null}
    </div>
  );
}
