import { FindingIndex } from "./FindingIndex";
import { Disclosure } from "./Disclosure";
import { Button, MicroLabel } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import type {
  ActionArtifact,
  PR,
  ReviewFinding,
  ReviewSeverity,
  ReviewState,
  ReviewDocument,
} from "../../../lib/types";
import { FindingCategoryTag } from "../review/FindingCategoryTag";

import { artifactProvenance } from "./artifact";
import { ReviewVerdict } from "../review/ReviewVerdict";

const SEVERITY_RAIL: Record<ReviewSeverity, string> = {
  blocking: "before:bg-danger",
  warning: "before:bg-syn-number",
  nitpick: "before:bg-syn-type",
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
  current,
  stale,
  loading,
  error,
  onRetry,

  onFocusFinding,
}: {
  pr: PR;
  artifact: ActionArtifact | undefined;
  previousReviews?: ActionArtifact[];
  /** Includes the artifact/head comparison owned by PRDetail. */
  current?: ReviewDocument;
  stale: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onFocusFinding: (finding: ReviewFinding) => void;
}) {
  const history = (
    stale && artifact ? [artifact, ...previousReviews] : previousReviews
  ).filter((entry) => entry.sha !== pr.headSHA && entry.review);
  const provenance = artifactProvenance(artifact);
  const githubState = current
    ? githubStateLabel(pr.reviewState, current.verdict.safeToMerge)
    : reviewStateLabel(pr.reviewState);

  return (
    <Disclosure
      label="Review"
      meta={
        <>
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
        </>
      }
    >
      {stale && artifact ? (
        <p className="px-2 text-meta text-fg-faint">
          This review is from an older commit.
        </p>
      ) : current ? (
        <>
          <div className="px-2">
            <ReviewVerdict review={current} />
          </div>

          {current.findings.length > 0 ? (
            <FindingIndex
              key={JSON.stringify([artifact?.sha, artifact?.createdAt])}
              findings={current.findings}
              onFocusFinding={onFocusFinding}
            />
          ) : (
            <p className="px-2 text-meta text-fg-faint">
              {current.unverified
                ? "No finding could be verified against the changed code."
                : "No issues found in the changed code."}
            </p>
          )}

          {current.omitted ? (
            <p className="mt-2 px-2 text-micro text-fg-faint">
              {current.omitted} duplicate finding
              {current.omitted === 1 ? "" : "s"} skipped.
            </p>
          ) : null}
          {current.unverified ? (
            <p className="mt-1 px-2 text-micro text-fg-faint">
              {current.unverified} unverified finding
              {current.unverified === 1 ? "" : "s"} hidden
              {current.unverifiedBlocking
                ? ` (${current.unverifiedBlocking} blocking, verdict stays conservative)`
                : ""}
              .
            </p>
          ) : null}
        </>
      ) : loading ? (
        <p className="px-2 text-meta leading-4.5 text-fg-faint">
          Loading review…
        </p>
      ) : error ? (
        <div role="alert" className="flex flex-col gap-1 px-2">
          <p className="text-meta leading-4.5 text-fg-faint">
            Can’t load this review. {error}
          </p>
          <Button variant="outline" className="self-start" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : (
        <p className="px-2 text-meta leading-4.5 text-fg-faint">
          No review yet. Ask your harness to run a Triage review on this PR.
        </p>
      )}
      {history.length > 0 ? (
        <div className="mt-3 px-2 pt-3">
          <MicroLabel className="mb-2 block">Previous reviews</MicroLabel>
          {history.map((entry) => (
            <PreviousReview key={entry.sha} artifact={entry} />
          ))}
        </div>
      ) : null}
    </Disclosure>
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

function PreviousReview({ artifact }: { artifact: ActionArtifact }) {
  const review = artifact.review;
  if (!review) return null;
  const count = review.findings.length;
  return (
    <details className="py-2 last:pb-0 first-of-type:pt-0">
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
