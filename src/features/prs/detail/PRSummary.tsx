import { Check, Copy, ExternalLink } from "lucide-react";
import { StatusIcon } from "../../../components/StatusBadge";
import { Button } from "../../../components/ui";
import { openExternal } from "../../../lib/open";
import { formatAgo } from "../../../lib/time";
import type { PR } from "../../../lib/types";
import { useCopy } from "../../../lib/useCopy";
import { PRStateTag } from "../PRStateTag";
import { prStatus } from "../prStatus";
import { ChangeStat } from "./ChangeStat";

/**
 * Terminal detail state. Once a PR is merged or closed there is no head left to
 * diff or review, so the live document gives way to the receipt: what landed,
 * where, when.
 * Esc and Back still close the pane.
 */
export function PRSummary({ pr }: { pr: PR }) {
  const status = prStatus(pr);
  if (status !== "merged" && status !== "closed") return null;
  const merged = status === "merged";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto [--detail-inset:clamp(12px,1.5vw,24px)]">
      <div className="mx-auto flex w-full max-w-190 flex-col gap-5.5 px-(--detail-inset) pt-6 pb-10">
        <header>
          <h1 className="flex min-w-0 flex-wrap items-baseline gap-2 text-pr-title font-semibold tracking-[-0.03em] text-balance text-fg">
            <span className="min-w-0 wrap-anywhere">{pr.title}</span>
            <PRStateTag status={status} />
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-meta text-fg-faint">
            <span className="text-fg-muted">{pr.author}</span>
            <span className="font-mono">
              {pr.branch} → {pr.baseBranch}
            </span>
            <ChangeStat
              additions={pr.additions}
              deletions={pr.deletions}
              files={pr.changedFiles}
            />
          </div>
        </header>

        <div className="flex flex-col gap-3">
          <p className="text-ui text-fg">
            {merged ? (
              <>
                Merged into <span className="font-mono">{pr.baseBranch}</span>
                {pr.mergedBy ? (
                  <>
                    {" "}
                    by <span className="text-fg-muted">{pr.mergedBy}</span>
                  </>
                ) : null}
              </>
            ) : (
              <span className="text-fg-muted">Closed without merging</span>
            )}
          </p>

          <Receipt pr={pr} merged={merged} />

          <p className="text-meta text-fg-faint">
            {merged
              ? "The diff, conversation and review are no longer updated."
              : "The branch was kept. It can be reopened on GitHub."}
          </p>

          <div>
            <Button
              className="rounded-md!"
              variant="primary"
              onClick={() => void openExternal(pr.url)}
            >
              <ExternalLink className="size-4" aria-hidden />
              Open on GitHub
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The facts of the merge, frozen at the moment it landed. */
function Receipt({ pr, merged }: { pr: PR; merged: boolean }) {
  const sha = pr.mergeCommitSHA ?? "";
  const { copied, copy } = useCopy(sha);

  return (
    <dl className="grid grid-cols-[minmax(94px,25%)_minmax(0,1fr)] gap-x-4 rounded-[11px] border border-line/75 bg-surface px-4 py-1.5 text-meta text-fg-body *:flex *:min-h-9 *:items-center [&>dt]:text-fg-muted">
      {merged && sha ? (
        <>
          <dt>Merge commit</dt>
          <dd className="gap-1">
            <span className="font-mono tabular-nums">{sha.slice(0, 7)}</span>
            <button
              type="button"
              onClick={() => void copy()}
              title={copied ? "Copied" : "Copy merge commit"}
              aria-label={copied ? "Copied" : "Copy merge commit"}
              className="-my-1 flex size-5 items-center justify-center rounded-md text-fg-faint transition-colors hover:bg-surface hover:text-fg"
            >
              {copied ? (
                <Check className="size-3.5 text-accent" aria-hidden />
              ) : (
                <Copy className="size-3.5" aria-hidden />
              )}
            </button>
          </dd>
        </>
      ) : null}

      {merged && pr.mergedAt ? (
        <>
          <dt>Merged</dt>
          <dd className="font-mono tabular-nums">{formatAgo(pr.mergedAt)}</dd>
        </>
      ) : null}

      {pr.checkStatus !== "none" ? (
        <>
          <dt>Checks</dt>
          <dd>
            <StatusIcon kind="check" state={pr.checkStatus} withLabel />
          </dd>
        </>
      ) : null}

      {pr.reviewState !== "none" ? (
        <>
          <dt>Review</dt>
          <dd>
            <StatusIcon kind="review" state={pr.reviewState} withLabel />
          </dd>
        </>
      ) : null}

      {pr.createdAt ? (
        <>
          <dt>Opened</dt>
          <dd className="font-mono tabular-nums">{formatAgo(pr.createdAt)}</dd>
        </>
      ) : null}

      <dt>Head</dt>
      <dd className="font-mono tabular-nums">{pr.headSHA.slice(0, 7)}</dd>
    </dl>
  );
}
