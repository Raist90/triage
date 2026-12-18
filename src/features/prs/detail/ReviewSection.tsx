import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { StatusIcon } from "../../../components/StatusBadge";
import { Button, IconButton } from "../../../components/ui";
import {
  describeError,
  dismissFinding,
  restoreFinding,
} from "../../../lib/api";
import { cx } from "../../../lib/cx";
import type {
  ActionArtifact,
  InlineComment,
  PR,
  ReviewFinding,
  ReviewSeverity,
} from "../../../lib/types";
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
  stale,
  loading,
  error,
  onRetry,
  comments,
  onFocusFinding,
}: {
  pr: PR;
  artifact: ActionArtifact | undefined;
  /** Includes the artifact/head comparison owned by PRDetail. */
  stale: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Submitted and pending review comments. */
  comments: InlineComment[];
  onFocusFinding: (finding: ReviewFinding) => void;
}) {
  const queryClient = useQueryClient();
  const current = stale ? undefined : artifact?.review;
  const provenance = artifactProvenance(artifact);

  const invalidateReview = () => {
    void queryClient.invalidateQueries({
      queryKey: ["pr-artifact", pr.repo, pr.number, "review"],
    });
  };

  const dismiss = useMutation({
    mutationFn: (findingID: string) =>
      dismissFinding({ repo: pr.repo, number: pr.number, findingID }),
    onSuccess: invalidateReview,
  });
  const restore = useMutation({
    mutationFn: (key: string) =>
      restoreFinding({ repo: pr.repo, number: pr.number, key }),
    onSuccess: invalidateReview,
  });
  const busy = dismiss.isPending || restore.isPending;
  const failure = dismiss.error ?? restore.error;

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
          <ReviewVerdict review={current} />

          {current.findings.length > 0 ? (
            <div className="mt-2 flex flex-col">
              {current.findings.map((finding) => (
                <div
                  key={finding.id}
                  className={cx(
                    "relative flex items-start gap-1 border-b border-line/55 pr-0 pl-3 last:border-b-0",
                    "before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full",
                    SEVERITY_RAIL[finding.severity] ?? "before:bg-line-strong",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onFocusFinding(finding)}
                    title={`${finding.file}:${finding.line} · ${finding.title}`}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5 pr-1 text-left"
                  >
                    <span className="truncate font-mono text-micro text-fg-faint">
                      {finding.file}:{finding.line}
                    </span>
                    <span className="truncate text-meta text-fg-body">
                      {finding.title}
                    </span>
                  </button>
                  <IconButton
                    label={`Dismiss ${finding.title}`}
                    disabled={busy}
                    onClick={() => dismiss.mutate(finding.id)}
                    className="mt-1 size-6"
                  >
                    <X className="size-3.5" aria-hidden />
                  </IconButton>
                </div>
              ))}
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

          {current.dismissed && current.dismissed.length > 0 ? (
            <div className="mt-2">
              <p className="mb-1 text-micro font-medium tracking-[0.08em] text-fg-faint uppercase">
                Dismissed ({current.dismissed.length})
              </p>
              <div className="flex flex-col">
                {current.dismissed.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex items-center gap-1 border-b border-line/55 py-1.5 pl-3 last:border-b-0"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-micro text-fg-faint">
                        {entry.finding.file}:{entry.finding.line}
                      </span>
                      <span className="block truncate text-meta text-fg-body">
                        {entry.finding.title}
                      </span>
                      {entry.invalidatedHead ? (
                        <span className="block text-micro text-fg-faint">
                          Code changed since dismissal.
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => restore.mutate(entry.key)}
                    >
                      Restore
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {failure ? (
            <p role="alert" className="mt-2 text-meta text-danger">
              {describeError(failure)}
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
    </section>
  );
}
