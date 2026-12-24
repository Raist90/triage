import { useId } from "react";
import { Button, MicroLabel } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import type {
  ActionArtifact,
  InlineComment,
  PR,
  ReviewFinding,
  ReviewSeverity,
  ReviewState,
} from "../../../lib/types";
import { FindingCategoryTag } from "../review/FindingCategoryTag";
import { PublishDraft } from "../review/PublishDraft";
import { artifactProvenance } from "./artifact";
import { ReviewVerdict } from "../review/ReviewVerdict";

const SEVERITY_RAIL: Record<ReviewSeverity, string> = {
  blocking: "before:bg-danger",
  warning: "before:bg-fg-muted",
  nitpick: "before:bg-line-strong",
  praise: "before:bg-accent",
};

/**
 * Review as a bar section: the PR's GitHub state, the artifact verdict and a
 * compact index of every finding. The finding text lives on its diff line.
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
}) {
  const securityHeadingId = useId();
  const current = stale ? undefined : artifact?.review;
  const history = (
    stale && artifact ? [artifact, ...previousReviews] : previousReviews
  ).filter((entry) => entry.sha !== pr.headSHA && entry.review);
  const provenance = artifactProvenance(artifact);
  const securityFindings =
    current?.findings.filter((finding) => finding.category === "security") ??
    [];
  const otherFindings =
    current?.findings.filter((finding) => finding.category !== "security") ??
    [];
  const githubState = current
    ? githubStateLabel(pr.reviewState, current.verdict.safeToMerge)
    : reviewStateLabel(pr.reviewState);

  return (
    <section aria-label="Review">
      <div className="mb-2 flex items-baseline gap-2">
        <MicroLabel>Review</MicroLabel>
        <span className="ml-auto flex min-w-0 shrink items-baseline gap-2">
          {githubState ? (
            <span className="shrink-0 font-mono text-micro text-fg-faint">
              {githubState}
            </span>
          ) : null}
          {provenance ? (
            <span className="min-w-0 truncate font-mono text-micro text-fg-faint">
              {provenance}
            </span>
          ) : null}
        </span>
      </div>

      {stale && artifact ? (
        <p className="text-meta text-fg-faint">
          This review is from an older commit.
        </p>
      ) : current ? (
        <>
          <ReviewVerdict review={current} />

          {current.findings.length > 0 ? (
            <div className="mt-2 divide-y divide-line [&>div:first-child>button:first-of-type]:pt-0 [&>div:last-child>button:last-of-type]:pb-0">
              {securityFindings.length > 0 ? (
                <div
                  role="group"
                  aria-labelledby={securityHeadingId}
                  className="flex flex-col"
                >
                  <MicroLabel id={securityHeadingId} className="mb-2">
                    Security ·{" "}
                    <span className="font-mono tabular-nums">
                      {securityFindings.length}
                    </span>
                  </MicroLabel>
                  {securityFindings.map((finding) => (
                    <FindingIndexRow
                      key={finding.id}
                      finding={finding}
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
                      onFocusFinding={onFocusFinding}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-meta text-fg-faint">
              {current.unverified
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
          No review yet. Ask your harness to run a Triage review on this PR.
        </p>
      )}
      {history.length > 0 ? (
        <div className="mt-3 border-t border-line pt-3">
          <MicroLabel className="mb-2 block">Previous reviews</MicroLabel>
          {history.map((entry) => (
            <PreviousReview key={entry.sha} artifact={entry} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

const REVIEW_STATE_LABEL: Record<ReviewState, string | null> = {
  approved: "Approved",
  changes_requested: "Changes requested",
  review_required: "Review required",
  none: null,
};

function reviewStateLabel(state: ReviewState): string | null {
  return REVIEW_STATE_LABEL[state];
}

/** Show GitHub's state only when it says something the verdict does not. */
function githubStateLabel(
  state: ReviewState,
  safeToMerge: boolean,
): string | null {
  if (state === "approved" && !safeToMerge) return "Approved";
  if (state === "changes_requested" && safeToMerge) return "Changes requested";
  if (state === "review_required") return "Review required";
  return null;
}

function FindingIndexRow({
  finding,
  onFocusFinding,
}: {
  finding: ReviewFinding;
  onFocusFinding: (finding: ReviewFinding) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onFocusFinding(finding)}
      title={`${finding.file}:${finding.line} · ${finding.title}`}
      className={cx(
        "relative flex flex-col gap-1 border-b border-line py-2 pr-0 pl-3 text-left transition-colors last:border-b-0 hover:bg-surface",
        "before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full",
        SEVERITY_RAIL[finding.severity] ?? "before:bg-line-strong",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-micro text-fg-faint">
          {finding.file}:{finding.line}
        </span>
        <FindingCategoryTag category={finding.category} variant="index" />
      </span>
      <span className="truncate text-meta text-fg-body">{finding.title}</span>
    </button>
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
