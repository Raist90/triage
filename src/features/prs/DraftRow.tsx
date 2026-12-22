import { GitPullRequest, GitPullRequestDraft } from "lucide-react";
import { cx } from "../../lib/cx";
import { formatRelative } from "../../lib/time";
import { reasonStatusFor, type DeckPR } from "./deck";
import { GroupToggle } from "./GroupToggle";
import { StatusReason } from "./StatusReason";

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

export function DraftRow({
  pr,
  optionId,
  cursor,
  selected,
  tab,
  showRepo,
  group,
  onPick,
}: {
  pr: DeckPR;
  optionId: string;
  cursor: boolean;
  selected: boolean;
  tab: string;
  /** Show the repo name only when the list spans repositories. */
  showRepo: boolean;
  /** Linked-group membership when this row is an anchor or child. */
  group?: { count: number; expanded: boolean; onToggle: () => void };
  child?: boolean;
  onPick: () => void;
}) {
  const reason = reasonStatusFor(pr, tab);
  const activeFill = selected || cursor;

  return (
    <div role="row">
      <div
        id={optionId}
        role="gridcell"
        aria-selected={selected}
        onClick={onPick}
        className={cx(
          "group relative flex w-full cursor-default flex-wrap items-center gap-x-2 gap-y-1 rounded-sm p-2 text-left transition-colors duration-120",
          selected ? "text-fg" : "text-fg-muted hover:text-fg",
        )}
      >
        <span
          aria-hidden="true"
          className={cx(
            "row-fill group-hover:bg-surface/70",
            activeFill && "bg-surface/70",
          )}
        />
        <span
          title={pr.isDraft ? "Draft pull request" : "Ready for review"}
          className={cx(
            "relative z-1 inline-flex shrink-0 items-center",
            pr.isDraft ? "text-fg-faint" : "text-accent",
          )}
        >
          {pr.isDraft ? (
            <GitPullRequestDraft className="size-3" aria-hidden />
          ) : (
            <GitPullRequest className="size-3" aria-hidden />
          )}
        </span>
        <span
          className={cx(
            "relative z-1 min-w-0 flex-1 truncate text-ui transition-colors duration-120",
            selected ? "text-accent" : "group-hover:text-fg",
          )}
        >
          {pr.title}
        </span>
        {showRepo ? (
          <span className="relative z-1 max-w-30 shrink-0 truncate font-mono text-micro text-fg-faint">
            {pr.repo}
          </span>
        ) : null}
        <span className="relative z-1 shrink-0 font-mono text-micro whitespace-nowrap text-fg-faint tabular-nums">
          {formatRelative(pr.updatedAt)}
        </span>
        <span className="relative z-1 flex min-w-0 basis-full items-center gap-2 text-meta">
          <span className="shrink-0 font-mono text-fg-faint tabular-nums">
            #{pr.number}
          </span>
          {reason.text ? (
            <StatusReason reason={reason} />
          ) : (
            <span className="flex-1" />
          )}
          <DiffStat pr={pr} />
          {group ? (
            <GroupToggle
              optionId={optionId}
              count={group.count}
              expanded={group.expanded}
              onToggle={group.onToggle}
            />
          ) : null}
        </span>
      </div>
    </div>
  );
}
