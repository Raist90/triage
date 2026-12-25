import { createPortal } from "react-dom";
import { DiffFacts } from "../diff/DiffFacts";
import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui";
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
      className="shrink-0 border-b border-line px-3 py-2 text-meta text-fg-muted"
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
  if (delta?.isPending || (!delta?.data?.diff && diffQuery.isPending)) {
    return (
      <>
        {pendingStrip}
        {notice}
        <div aria-hidden="true" className="m-3 rounded-md border border-line">
          {Array.from({ length: 4 }, (_, index) => (
            <div
              key={index}
              className="border-b border-line p-3 last:border-b-0"
            >
              <div className="h-3 w-1/2 rounded-sm bg-surface" />
            </div>
          ))}
        </div>
      </>
    );
  }

  if (!delta?.data?.diff && diffQuery.isError) {
    return (
      <>
        {pendingStrip}
        {notice}
        <div
          role="alert"
          className="m-3 rounded-md border border-line p-3 text-meta text-fg-faint"
        >
          <p className="text-fg-muted">Can’t load the diff.</p>
          <p className="mt-1">{describeError(diffQuery.error)}</p>
          <Button
            variant="outline"
            onClick={() => void diffQuery.refetch()}
            disabled={diffQuery.isFetching}
            className="mt-2"
          >
            {diffQuery.isFetching ? "Retrying…" : "Retry"}
          </Button>
        </div>
      </>
    );
  }

  if (!data || data.files.length === 0) {
    return (
      <>
        {pendingStrip}
        {notice}
        <p className="px-3 py-4 text-meta text-fg-faint">No file changes.</p>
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
        semanticAvailable={data.semanticAvailable}
        walkthrough={data.walkthrough}
        comments={incremental ? { ...comments, comments: [] } : comments}
        headSHA={pr.headSHA}
        canComment={!incremental && pr.state === "open" && pr.headSHA !== ""}
        viewerLogin={pr.viewerLogin}
        focusTarget={focusTarget}
        scope={scope}
        notice={notice}
        refreshing={
          !incremental && diffQuery.isFetching ? (
            <RefreshCw
              className="size-3 shrink-0 animate-spin text-fg-faint"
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
