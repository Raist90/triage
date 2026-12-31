import { useDelayedLoading } from "../../../lib/useDelayedLoading";
import { Skeleton } from "../../../components/Skeleton";
import { createPortal } from "react-dom";
import { DiffFacts } from "../diff/DiffFacts";
import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { FileDiff, RefreshCw } from "lucide-react";
import { ErrorState } from "../../../components/ErrorState";
import { StateView } from "../../../components/StateView";
import { describeError } from "../../../lib/api";
import type { PR, PRDiffResponse, ReviewDelta } from "../../../lib/types";
import type { DiffCommentsController } from "../diff/useDiffComments";
import { ReviewFindingsContext } from "../diff/ReviewFindingsContext";
import { DiffView, type DiffTarget } from "../diff/DiffView";

/** The loaded document's code half: strip, one scroll and every file. */
export function DiffDocument({
  active,
  toolbar,
  pr,
  prKey,
  diffQuery,
  comments,
  focusTarget,
  delta,
  scope,
  fallback,
}: {
  active: boolean;
  toolbar: HTMLDivElement | null;
  pr: PR;
  prKey: string;
  diffQuery: UseQueryResult<PRDiffResponse, Error>;
  comments: DiffCommentsController;
  focusTarget?: DiffTarget;
  delta?: UseQueryResult<ReviewDelta, Error>;
  scope?: ReactNode;
  fallback?: string | null;
}) {
  const notice = fallback ? (
    <p
      role="status"
      className="mx-(--detail-inset) mt-1 shrink-0 reading-panel px-3 py-2 text-meta text-fg-muted"
    >
      {fallback} Showing the full PR diff.
    </p>
  ) : null;
  const comparison = delta?.data;
  const incremental = comparison?.diff;
  const data = incremental ?? diffQuery.data;
  const effective = incremental
    ? {
        ...pr,
        changedFiles: incremental.files.length,
        additions: incremental.files.reduce(
          (total, file) => total + file.additions,
          0,
        ),
        deletions: incremental.files.reduce(
          (total, file) => total + file.deletions,
          0,
        ),
        commitCount: comparison.commits,
      }
    : pr;

  const pendingStrip =
    active && toolbar
      ? createPortal(
          <>
            {scope}
            <DiffFacts pr={effective} diff />
          </>,
          toolbar,
        )
      : null;
  const pending = !!delta?.isPending || (!incremental && diffQuery.isPending);
  const loading = useDelayedLoading(
    pending,
    !active || !!delta?.isError || (!delta?.isPending && diffQuery.isError),
    `${pr.headSHA}:${delta ? "comparison" : "full"}`,
  );
  if (pending || loading.busy) {
    return (
      <>
        {pendingStrip}
        {notice}
        <div aria-busy className="min-h-0 overflow-hidden">
          {loading.visible && <DiffSkeleton files={effective.changedFiles} />}
        </div>
      </>
    );
  }

  if (!delta?.data?.diff && diffQuery.isError) {
    return (
      <>
        {pendingStrip}
        {notice}
        <div className="min-h-0 flex-1 overflow-y-auto wrap-anywhere">
          <ErrorState
            title="Can’t load the diff"
            message={describeError(diffQuery.error)}
            retrying={diffQuery.isFetching}
            onRetry={() => void diffQuery.refetch()}
          />
        </div>
      </>
    );
  }

  if (!data || data.files.length === 0) {
    return (
      <>
        {pendingStrip}
        {notice}
        <StateView icon={FileDiff} title="No file changes" />
      </>
    );
  }

  const content = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <DiffView
        key={
          incremental ? `${prKey}:${comparison.from}:${comparison.to}` : prKey
        }
        active={active}
        toolbar={toolbar}
        pr={effective}
        files={data.files}
        walkthrough={data.walkthrough}
        comments={incremental ? { ...comments, comments: [] } : comments}
        headSHA={pr.headSHA}
        canComment={!incremental && pr.state === "open" && pr.headSHA !== ""}
        viewerLogin={pr.state === "open" ? pr.viewerLogin : undefined}
        focusTarget={focusTarget}
        scope={scope}
        notice={notice}
        refreshing={
          !incremental && diffQuery.isFetching ? (
            <RefreshCw
              className="size-3 shrink-0 text-fg-faint motion-safe:animate-spin"
              aria-label="Refreshing diff"
            />
          ) : null
        }
      />
    </div>
  );
  return incremental ? (
    <ReviewFindingsContext value={{ stale: false }}>
      {content}
    </ReviewFindingsContext>
  ) : (
    content
  );
}

function DiffSkeleton({ files }: { files: number }) {
  const lines = [
    "w-1/2",
    "ml-5 w-2/3",
    "ml-5 w-1/3",
    "ml-10 w-1/2",
    "ml-5 w-1/4",
    "w-1/6",
  ];
  return (
    <div
      aria-hidden
      className="skeleton flex flex-col gap-3 px-(--detail-inset) pt-3.5"
    >
      {Array.from({ length: Math.min(files || 2, 4) }, (_, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-panel border border-line/75"
        >
          <div className="flex h-9 items-center gap-2 bg-raised px-3">
            <Skeleton className="size-3" secondary />
            <Skeleton className={i % 2 ? "h-3 w-1/3" : "h-3 w-1/2"} />
            <Skeleton className="ml-auto h-2.5 w-12" secondary />
          </div>
          <div className="flex h-6 items-center bg-surface px-3">
            <Skeleton secondary className="h-2 w-1/3" />
          </div>
          <div className="py-1">
            {lines.slice(0, i % 2 ? 4 : 6).map((width) => (
              <div key={width} className="flex h-5.25 items-center gap-3 px-3">
                <Skeleton secondary className="h-2 w-4" />
                <Skeleton secondary className="h-2 w-4" />
                <div className="min-w-0 flex-1">
                  <Skeleton className={`h-2.5 ${width}`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
