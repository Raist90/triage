import { Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import { formatAgo } from "../../../lib/time";
import type { ReviewFinding, ReviewSeverity } from "../../../lib/types";
import { FindingCategoryTag } from "../review/FindingCategoryTag";
import {
  liveFindingComment,
  publishedFindingTitle,
} from "../review/reviewState";
import { useReviewFindings } from "./ReviewFindingsContext";

const SEVERITY_TAG: Record<ReviewSeverity, string> = {
  blocking: "border-danger/32 text-danger",
  warning: "border-line text-fg-muted",
  nitpick: "border-line text-fg-faint",
  praise: "border-accent/28 text-accent",
};

/** The 2px rail is the only severity signal a scrolled thread needs. */
const SEVERITY_RAIL: Record<ReviewSeverity, string> = {
  blocking: "border-l-danger",
  warning: "border-l-fg-muted",
  nitpick: "border-l-line-strong",
  praise: "border-l-accent",
};

const DISMISSED_TAG =
  "inline-flex h-4.5 shrink-0 items-center rounded-sm border border-line px-1 font-mono text-micro text-fg-muted";

/**
 * One review finding rendered under the line it cites. A dismissed finding
 * collapses to one quiet row; Show expands the full muted thread with Hide and
 * Restore. Expansion is local UI state and resets with the thread.
 */
export function FindingThread({ finding }: { finding: ReviewFinding }) {
  const { artifact, comments, dismissal } = useReviewFindings();
  const [expanded, setExpanded] = useState(false);
  const when = artifact ? formatAgo(artifact.createdAt) : "";
  const published = comments
    ? liveFindingComment(comments, finding.id)
    : undefined;
  const pending = dismissal?.pendingID === finding.id;
  const error =
    dismissal?.error?.findingID === finding.id ? dismissal.error.message : null;
  const dismissTitle = published
    ? publishedFindingTitle(published)
    : "Dismiss finding";
  const dismissDisabled = published !== undefined || pending || !dismissal;
  const restoreDisabled = pending || !dismissal;

  if (finding.dismissed && !expanded) {
    return (
      <div
        data-finding-id={finding.id}
        className="border-l-2 border-dashed border-l-line-strong px-3 py-1"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full border border-line text-fg-faint">
            <Sparkles className="size-3" aria-hidden />
          </span>
          <span className={DISMISSED_TAG}>Dismissed</span>
          <span className="min-w-0 flex-1 truncate text-meta text-fg-faint">
            {finding.title}
          </span>
          {when ? (
            <span className="shrink-0 font-mono text-micro text-fg-faint">
              {when}
            </span>
          ) : null}
          <Button variant="ghost" onClick={() => setExpanded(true)}>
            Show
          </Button>
          <Button
            variant="ghost"
            disabled={restoreDisabled}
            title="Restore finding"
            onClick={() => dismissal?.setDismissed(finding.id, false)}
          >
            Restore
          </Button>
        </div>
        {error ? (
          <p role="alert" className="mt-1 text-meta text-danger">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const dismissed = finding.dismissed === true;
  return (
    <div
      data-finding-id={finding.id}
      className={cx(
        "border-l-2 px-3 py-2",
        dismissed
          ? "border-l-line"
          : (SEVERITY_RAIL[finding.severity] ?? "border-l-line-strong"),
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full border border-line text-fg-faint">
          <Sparkles className="size-3" aria-hidden />
        </span>
        <span
          className={cx(
            "text-meta font-medium",
            dismissed ? "text-fg-muted" : "text-fg-body",
          )}
        >
          triage review
        </span>
        <span
          className={cx(
            "inline-flex h-4.5 shrink-0 items-center rounded-sm border px-1 font-mono text-micro",
            dismissed
              ? "border-line text-fg-muted"
              : (SEVERITY_TAG[finding.severity] ?? "border-line text-fg-faint"),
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
        {dismissed ? <span className={DISMISSED_TAG}>Dismissed</span> : null}
        {when ? (
          <span className="ml-auto shrink-0 font-mono text-micro text-fg-faint">
            {when}
          </span>
        ) : null}
        {dismissed ? (
          <>
            <Button variant="ghost" onClick={() => setExpanded(false)}>
              Hide
            </Button>
            <Button
              variant="ghost"
              disabled={restoreDisabled}
              title="Restore finding"
              onClick={() => dismissal?.setDismissed(finding.id, false)}
            >
              Restore
            </Button>
          </>
        ) : (
          <Button
            variant="ghost"
            disabled={dismissDisabled}
            title={dismissTitle}
            onClick={() => dismissal?.setDismissed(finding.id, true)}
          >
            Dismiss
          </Button>
        )}
      </div>

      <h3
        className={cx(
          "mt-1 text-ui font-medium",
          dismissed ? "text-fg-muted" : "text-fg",
        )}
      >
        {finding.title}
      </h3>
      <p className="mt-1 max-w-[72ch] text-meta leading-4.5 text-fg-muted">
        {finding.claim}
      </p>
      {finding.suggestion ? (
        <p
          className={cx(
            "mt-1 max-w-[72ch] text-meta leading-4.5",
            dismissed ? "text-fg-muted" : "text-fg-body",
          )}
        >
          {finding.suggestion}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-meta text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
