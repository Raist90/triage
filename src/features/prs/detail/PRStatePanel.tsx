import { CircleAlert, GitMerge, GitPullRequestClosed } from "lucide-react";
import { Button } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import { usePRDetail } from "./PRDetailContext";
import { stackBlockerMessage } from "./useStackMergeBlocker";

/** Confirmation bar or a failed action, rendered below the detail bar. */
export function PRStatePanel() {
  const { pr, mutations, stackBlocker } = usePRDetail();
  const { confirming, error, notice, pending, submitting } = mutations;
  if (!confirming && !error && !notice) return null;

  const merge = confirming === "merge";
  const Icon = merge ? GitMerge : GitPullRequestClosed;
  return (
    <div className="mx-(--detail-inset) my-1 max-h-[45%] shrink-0 overflow-y-auto reading-panel px-3.5 py-3 wrap-anywhere">
      {confirming && (
        <section
          aria-label={
            merge ? "Confirm squash merge" : "Confirm close pull request"
          }
          className="flex flex-wrap items-center gap-x-4 gap-y-2.5"
        >
          <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-2.5">
            <Icon aria-hidden className="mt-1 size-4 shrink-0 text-fg-muted" />
            <div className="min-w-0">
              <p className="font-display text-lead font-semibold text-fg">
                {merge ? "Squash merge" : "Close"}{" "}
                <span className="font-mono text-prose font-medium tabular-nums">
                  #{pr.number}
                </span>
                {merge ? "?" : " without merging?"}
              </p>
              {merge ? (
                <>
                  <p className="text-meta text-fg-muted">
                    Merge{" "}
                    <span className="font-mono text-fg-body tabular-nums">
                      {pr.headSHA.slice(0, 7)}
                    </span>{" "}
                    into{" "}
                    <span className="font-mono text-fg-body tabular-nums">
                      {pr.baseBranch}
                    </span>
                  </p>
                  {stackBlocker ? (
                    <p className="mt-1 text-meta text-fg-muted">
                      {stackBlockerMessage(stackBlocker)}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="text-meta text-fg-muted">
                  The branch is kept. You can reopen it on GitHub.
                </p>
              )}
            </div>
          </div>
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <Button
              onClick={mutations.closeConfirm}
              disabled={pending}
              className="hover:bg-raised"
            >
              Cancel
            </Button>
            {merge ? (
              <Button
                variant="primary"
                onClick={mutations.merge}
                disabled={pending || stackBlocker !== null}
              >
                {submitting === "merge" ? "Merging…" : "Squash merge"}
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={mutations.close}
                disabled={pending}
              >
                {submitting === "close" ? "Closing…" : "Close pull request"}
              </Button>
            )}
          </div>
        </section>
      )}
      {error || notice ? (
        <p
          role="alert"
          className={cx(
            "flex items-start gap-2.5 text-ui not-first:mt-2",
            error ? "text-danger" : "text-fg-body",
          )}
        >
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error ?? notice}
        </p>
      ) : null}
    </div>
  );
}
