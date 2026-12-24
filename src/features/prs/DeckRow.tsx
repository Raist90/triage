import { GitPullRequest, GitPullRequestDraft } from "lucide-react";
import { cx } from "../../lib/cx";
import type { PRTabID } from "../../lib/types";
import { formatRelative } from "../../lib/time";
import { reasonStatusFor, type DeckPR } from "./deck";
import { StatusReason } from "./StatusReason";
import { TargetLabel } from "./TargetLabel";

function DiffStat({ pr }: { pr: DeckPR }) {
  if (pr.additions + pr.deletions === 0) return null;
  const files = `${pr.changedFiles} file${pr.changedFiles === 1 ? "" : "s"}`;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 font-mono text-micro whitespace-nowrap tabular-nums"
      title={`${files} changed · +${pr.additions} −${pr.deletions}`}
    >
      <span className="text-accent">+{pr.additions}</span>
      <span className="text-danger">−{pr.deletions}</span>
    </span>
  );
}

export function DeckRow({
  pr,
  optionId,
  cursor,
  selected,
  tab,
  showRepo,
  targets,
  onClick,
}: {
  pr: DeckPR;
  optionId: string;
  /** Keyboard cursor position; independent of selection. */
  cursor: boolean;
  /** The open PR. */
  selected: boolean;
  /** Waiting buckets are de-emphasised. */
  tab: PRTabID;
  /** Show the repo name only when the list spans repositories. */
  showRepo: boolean;
  targets?: DeckPR[];
  onClick: () => void;
}) {
  const reason = reasonStatusFor(pr, tab);

  return (
    <div role="row">
      <div
        id={optionId}
        role="gridcell"
        aria-selected={selected}
        onClick={onClick}
        className="group relative grid min-h-13 w-full cursor-default grid-cols-[minmax(0,1fr)_auto] content-center gap-x-3 gap-y-1 px-3 py-2 text-left"
      >
        <span
          aria-hidden="true"
          className={cx(
            "row-fill",
            selected
              ? "bg-surface"
              : cursor
                ? "bg-surface/60"
                : "group-hover:bg-surface/60",
          )}
        />
        {selected ? (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 z-1 w-0.5 bg-accent"
          />
        ) : null}
        <span className="relative z-1 min-w-0 truncate text-ui font-medium text-fg">
          <span
            title={pr.isDraft ? "Draft pull request" : "Ready for review"}
            className={cx(
              "mr-1.5 inline-flex shrink-0 items-center align-[-2px]",
              pr.isDraft ? "text-fg-faint" : "text-accent",
            )}
          >
            {pr.isDraft ? (
              <GitPullRequestDraft className="size-3" aria-hidden />
            ) : (
              <GitPullRequest className="size-3" aria-hidden />
            )}
          </span>
          {pr.title}
        </span>
        <span className="relative z-1 self-center font-mono text-micro whitespace-nowrap text-fg-faint tabular-nums">
          {formatRelative(pr.updatedAt)}
        </span>
        <span className="relative z-1 col-span-2 flex min-w-0 items-center gap-2 text-meta">
          <span className="shrink-0 font-mono text-fg-faint tabular-nums">
            #{pr.number}
          </span>
          {targets && <TargetLabel repo={pr.repo} targets={targets} />}
          {reason.text ? (
            <StatusReason reason={reason} />
          ) : (
            <span className="flex-1" />
          )}
          {showRepo ? (
            <span className="max-w-30 shrink-0 truncate font-mono text-fg-faint">
              {pr.repo}
            </span>
          ) : null}
          <DiffStat pr={pr} />
        </span>
      </div>
    </div>
  );
}
