import { CircleSlash } from "lucide-react";
import { useId } from "react";
import { StatusIcon } from "../../../components/StatusBadge";
import { Button, IconButton } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import type {
  ActionArtifact,
  InlineComment,
  PR,
  ReviewFinding,
  ReviewSeverity,
} from "../../../lib/types";
import { FindingCategoryTag } from "../review/FindingCategoryTag";
import { PublishDraft } from "../review/PublishDraft";
import { ReviewVerdict } from "../review/ReviewVerdict";
import {
  activeFindings,
  dismissedFindings,
  effectiveVerdict,
  liveFindingComment,
  publishedFindingTitle,
} from "../review/reviewState";
import { artifactProvenance } from "./artifact";
import type { FindingDismissalController } from "./useFindingDismissal";

const SEVERITY_RAIL: Record<ReviewSeverity, string> = {
  blocking: "before:bg-danger",
  warning: "before:bg-fg-muted",
  nitpick: "before:bg-line-strong",
  praise: "before:bg-accent",
};

/**
 * Review as a bar section: the PR's GitHub state, the effective verdict and a
 * compact index of every active finding. Dismissed findings leave the index
 * for a collapsed group below the review. The finding text lives on its diff
 * line.
 */
export function ReviewSection({
  pr,
  artifact,
  previousReviews = [],
  stale,
  loading,
  error,
  onRetry,
  comments,
  onFocusFinding,
  dismissal,
}: {
  pr: PR;
  artifact: ActionArtifact | undefined;
  previousReviews?: ActionArtifact[];
  /** Includes the artifact/head comparison owned by PRDetail. */
  stale: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Submitted and pending review comments. */
  comments: InlineComment[];
  onFocusFinding: (finding: ReviewFinding) => void;
  /** Dismiss or restore a finding on this head. */
  dismissal: FindingDismissalController;
}) {
  const securityHeadingId = useId();
  const current = stale ? undefined : artifact?.review;
  const history = (
    stale && artifact ? [artifact, ...previousReviews] : previousReviews
  ).filter((entry) => entry.sha !== pr.headSHA && entry.review);
  const provenance = artifactProvenance(artifact);
  const active = current ? activeFindings(current.findings) : [];
  const dismissed = current ? dismissedFindings(current.findings) : [];
  const securityFindings = active.filter(
    (finding) => finding.category === "security",
  );
  const otherFindings = active.filter(
    (finding) => finding.category !== "security",
  );

  return (
    <section aria-label="Review">
      <div className="mb-2 flex items-baseline gap-2">
        <span className="text-micro font-medium tracking-[0.08em] text-fg-faint uppercase">
          Review
        </span>
        {provenance ? (
          <span className="ml-auto min-w-0 shrink-0 truncate font-mono text-micro text-fg-faint">
            {provenance}
          </span>
        ) : null}
      </div>

      {pr.reviewState !== "none" ? (
        <div className="mb-2">
          <StatusIcon kind="review" state={pr.reviewState} withLabel />
        </div>
      ) : null}

      {stale && artifact ? (
        <p className="text-meta text-fg-faint">
          This review is from an older commit.
        </p>
      ) : current ? (
        <>
          <ReviewVerdict
            review={current}
            findings={active}
            verdict={effectiveVerdict(current)}
          />

          {active.length > 0 ? (
            <div className="mt-2 divide-y divide-line [&>div:first-child>div>button:first-of-type]:pt-0 [&>div:last-child>div>button:first-of-type]:pb-0">
              {securityFindings.length > 0 ? (
                <div
                  role="group"
                  aria-labelledby={securityHeadingId}
                  className="flex flex-col"
                >
                  <div
                    id={securityHeadingId}
                    className="mb-2 text-micro font-medium tracking-[0.08em] text-fg-faint uppercase"
                  >
                    Security ·{" "}
                    <span className="font-mono tabular-nums">
                      {securityFindings.length}
                    </span>
                  </div>
                  {securityFindings.map((finding) => (
                    <FindingIndexRow
                      key={finding.id}
                      finding={finding}
                      comments={comments}
                      dismissal={dismissal}
                      onFocusFinding={onFocusFinding}
                    />
                  ))}
                </div>
              ) : null}
              {otherFindings.length > 0 ? (
                <div className="flex flex-col">
                  {otherFindings.map((finding) => (
                    <FindingIndexRow
                      key={finding.id}
                      finding={finding}
                      comments={comments}
                      dismissal={dismissal}
                      onFocusFinding={onFocusFinding}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-meta text-fg-faint">
              {dismissed.length === 0 && current.unverified
                ? "No finding could be verified against the changed code."
                : "No issues found in the changed code."}
            </p>
          )}

          {current.omitted ? (
            <p className="mt-2 text-micro text-fg-faint">
              {current.omitted} duplicate finding
              {current.omitted === 1 ? "" : "s"} skipped.
            </p>
          ) : null}
          {current.unverified ? (
            <p className="mt-1 text-micro text-fg-faint">
              {current.unverified} unverified finding
              {current.unverified === 1 ? "" : "s"} hidden
              {current.unverifiedBlocking
                ? ` (${current.unverifiedBlocking} blocking, verdict stays conservative)`
                : ""}
              .
            </p>
          ) : null}

          {pr.state === "open" ? (
            <PublishDraft
              repo={pr.repo}
              number={pr.number}
              findings={current.findings}
              comments={comments}
              pending={pr.pendingReview === true}
            />
          ) : null}
        </>
      ) : loading ? (
        <p className="text-meta leading-4.5 text-fg-faint">Loading review…</p>
      ) : error ? (
        <div role="alert" className="flex flex-col gap-1">
          <p className="text-meta leading-4.5 text-fg-faint">
            Can’t load this review. {error}
          </p>
          <Button variant="outline" className="self-start" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : (
        <p className="text-meta leading-4.5 text-fg-faint">
          No review for{" "}
          <span className="font-mono">{pr.headSHA.slice(0, 7)}</span> yet. Ask
          your harness to run a Triage review on this PR.
        </p>
      )}
      {dismissed.length > 0 || history.length > 0 ? (
        <div className="mt-3 border-t border-line pt-3">
          {dismissed.length > 0 ? (
            <DismissedFindings findings={dismissed} dismissal={dismissal} />
          ) : null}
          {history.length > 0 ? (
            <>
              <h3 className="mb-2 text-micro font-medium tracking-[0.08em] text-fg-faint uppercase">
                Previous reviews
              </h3>
              {history.map((entry) => (
                <PreviousReview key={entry.sha} artifact={entry} />
              ))}
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function FindingIndexRow({
  finding,
  comments,
  dismissal,
  onFocusFinding,
}: {
  finding: ReviewFinding;
  comments: InlineComment[];
  dismissal: FindingDismissalController;
  onFocusFinding: (finding: ReviewFinding) => void;
}) {
  const published = liveFindingComment(comments, finding.id);
  const pending = dismissal.pendingID === finding.id;
  const disabled = published !== undefined || pending;
  const error =
    dismissal.error?.findingID === finding.id ? dismissal.error.message : null;
  return (
    <div
      className={cx(
        "relative border-b border-line/55 last:border-b-0",
        "before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full",
        SEVERITY_RAIL[finding.severity] ?? "before:bg-line-strong",
      )}
    >
      <div className="flex min-w-0 items-center gap-1 pr-1">
        <button
          type="button"
          onClick={() => onFocusFinding(finding)}
          title={`${finding.file}:${finding.line} · ${finding.title}`}
          className="flex min-w-0 flex-1 flex-col gap-1 py-2 pl-3 text-left"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-mono text-micro text-fg-faint">
              {finding.file}:{finding.line}
            </span>
            <FindingCategoryTag category={finding.category} variant="index" />
          </span>
          <span className="truncate text-meta text-fg-body">
            {finding.title}
          </span>
        </button>
        <IconButton
          label={`Dismiss finding ${finding.title}`}
          title={
            published ? publishedFindingTitle(published) : "Dismiss finding"
          }
          disabled={disabled}
          onClick={() => dismissal.setDismissed(finding.id, true)}
        >
          <CircleSlash className="size-3.5" aria-hidden />
        </IconButton>
      </div>
      {error ? (
        <p role="alert" className="px-3 pb-2 text-meta text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function DismissedFindings({
  findings,
  dismissal,
}: {
  findings: ReviewFinding[];
  dismissal: FindingDismissalController;
}) {
  return (
    <details className="border-b border-line py-2 first-of-type:pt-0 last-of-type:border-b-0 last-of-type:pb-0">
      <summary className="cursor-pointer rounded-sm text-meta text-fg-muted hover:text-fg">
        Dismissed findings ({findings.length})
      </summary>
      {findings.map((finding) => {
        const pending = dismissal.pendingID === finding.id;
        const error =
          dismissal.error?.findingID === finding.id
            ? dismissal.error.message
            : null;
        return (
          <div
            key={finding.id}
            className="relative mt-2 pl-3 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:rounded-full before:bg-line-strong"
          >
            <div className="font-mono text-meta text-fg-faint">
              {finding.file}:{finding.line}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-meta text-fg-muted">
              <span>{finding.severity}</span>
              <FindingCategoryTag category={finding.category} variant="index" />
            </div>
            <h4 className="mt-1 text-meta font-medium wrap-anywhere text-fg">
              {finding.title}
            </h4>
            <Button
              variant="outline"
              className="mt-1"
              disabled={pending}
              title="Restore finding"
              onClick={() => dismissal.setDismissed(finding.id, false)}
            >
              Restore
            </Button>
            {error ? (
              <p role="alert" className="mt-1 text-meta text-danger">
                {error}
              </p>
            ) : null}
          </div>
        );
      })}
    </details>
  );
}

function PreviousReview({ artifact }: { artifact: ActionArtifact }) {
  const review = artifact.review;
  if (!review) return null;
  const count = review.findings.length;
  return (
    <details className="border-b border-line py-2 last:border-b-0 last:pb-0 first-of-type:pt-0">
      <summary className="cursor-pointer rounded-sm text-meta text-fg-muted hover:text-fg">
        <span className="font-mono" title={artifact.sha}>
          {artifact.sha.slice(0, 7)}
        </span>
        {" · "}
        {count} {count === 1 ? "finding" : "findings"}
      </summary>
      <p className="mt-2 text-meta text-fg-muted">{review.verdict.summary}</p>
      {review.findings.map((finding) => (
        <div
          key={finding.id}
          className={cx(
            "relative mt-2 pl-3 wrap-anywhere",
            "before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:rounded-full",
            SEVERITY_RAIL[finding.severity] ?? "before:bg-line-strong",
          )}
        >
          <div className="font-mono text-meta text-fg-faint">
            {finding.file}:{finding.line}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-meta text-fg-muted">{finding.severity}</span>
            <FindingCategoryTag category={finding.category} variant="index" />
          </div>
          <h4 className="text-meta font-medium text-fg">{finding.title}</h4>
          <p className="mt-1 text-meta text-fg-muted">{finding.claim}</p>
          {finding.suggestion ? (
            <p className="mt-1 text-meta text-fg-body">{finding.suggestion}</p>
          ) : null}
        </div>
      ))}
    </details>
  );
}
