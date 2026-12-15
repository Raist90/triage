import { describeError } from "../../../lib/api";
import { Button } from "../../../components/ui";
import type { CommitPaneStatus } from "./commits";

/** Loading, error and empty placeholders for the Commits pane. */
export function CommitPaneNotice({
  status,
  onRetryCommits,
  onRetryDiff,
}: {
  status: CommitPaneStatus;
  onRetryCommits: () => void;
  onRetryDiff: () => void;
}) {
  switch (status.kind) {
    case "ready":
      return null;
    case "list-loading":
      return (
        <div aria-label="Loading commits" className="border-b border-line p-3">
          <div className="h-3 w-1/2 shimmer rounded-sm" />
        </div>
      );
    case "list-error":
      return (
        <ErrorNotice
          title="Can’t load commits."
          error={status.error}
          onRetry={onRetryCommits}
        />
      );
    case "diff-error":
      return (
        <ErrorNotice
          title="Can’t load the diff."
          error={status.error}
          onRetry={onRetryDiff}
        />
      );
    case "diff-loading":
      return (
        <p
          aria-busy="true"
          className="border-b border-line p-3 text-meta text-fg-faint"
        >
          Loading commit diff…
        </p>
      );
    case "no-changes":
      return (
        <p className="border-b border-line p-3 text-meta text-fg-faint">
          This commit has no file changes.
        </p>
      );
    case "no-commits":
      return (
        <p className="border-b border-line p-3 text-meta text-fg-faint">
          No commits.
        </p>
      );
  }
}

function ErrorNotice({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: Error;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="m-3 rounded-md border border-line p-3 text-meta text-fg-faint"
    >
      <p className="text-fg-muted">{title}</p>
      <p className="mt-1">{describeError(error)}</p>
      <Button variant="outline" onClick={onRetry} className="mt-2">
        Retry
      </Button>
    </div>
  );
}
