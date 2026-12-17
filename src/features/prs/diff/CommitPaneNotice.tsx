import { CircleSlash, Inbox } from "lucide-react";
import { describeError } from "../../../lib/api";
import { StateView } from "../../../components/StateView";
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
        <StateView
          layout="inline"
          role="status"
          className="border-b border-line px-6"
          title="Loading commits"
          description="Fetching commits for this pull request."
        />
      );
    case "list-error":
      return (
        <StateView
          layout="inline"
          role="alert"
          tone="danger"
          icon={CircleSlash}
          className="border-b border-line px-6"
          title="Can’t load commits."
          description={describeError(status.error)}
          action={
            <Button variant="outline" onClick={onRetryCommits} className="mt-1">
              Retry
            </Button>
          }
        />
      );
    case "diff-error":
      return (
        <StateView
          layout="inline"
          role="alert"
          tone="danger"
          icon={CircleSlash}
          className="border-b border-line px-6"
          title="Can’t load the diff."
          description={describeError(status.error)}
          action={
            <Button variant="outline" onClick={onRetryDiff} className="mt-1">
              Retry
            </Button>
          }
        />
      );
    case "diff-loading":
      return (
        <StateView
          layout="inline"
          role="status"
          className="border-b border-line px-6"
          title="Loading commit diff…"
        />
      );
    case "no-changes":
      return (
        <StateView
          layout="inline"
          icon={Inbox}
          className="border-b border-line px-6"
          title="This commit has no file changes."
        />
      );
    case "no-commits":
      return (
        <StateView
          layout="inline"
          icon={Inbox}
          className="border-b border-line px-6"
          title="No commits."
        />
      );
  }
}
