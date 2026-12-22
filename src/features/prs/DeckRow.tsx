import { GitPullRequest, GitPullRequestDraft } from "lucide-react";
import { cx } from "../../lib/cx";
import { formatRelative } from "../../lib/time";
import { isDim, reasonStatusFor, type DeckBucketID, type DeckPR } from "./deck";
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

export function DeckRow({
  pr,
  optionId,
  cursor,
  selected,
  tab,
  bucket,
  showRepo,
  group,
  onClick,
}: {
  pr: DeckPR;
  optionId: string;
  /** Keyboard cursor position; independent of selection. */
  cursor: boolean;
  /** The open PR. */
  selected: boolean;
  /** Waiting buckets are de-emphasised. */
  tab: string;
  bucket: DeckBucketID;
  /** Show the repo name only when the list spans repositories. */
  showRepo: boolean;
  /** Linked-group membership when this row is an anchor or child. */
  group?: { count: number; expanded: boolean; onToggle: () => void };
  child?: boolean;
  onClick: () => void;
}) {
  const dim = !selected && isDim(pr, tab, bucket);
  const reason = reasonStatusFor(pr, tab);
  const activeFill = selected || cursor;

  return (
    <div role="row">
      <div
        id={optionId}
        role="gridcell"
        aria-selected={selected}
        onClick={onClick}
        className={cx(
          "group relative grid h-13 w-full cursor-default grid-cols-[minmax(0,1fr)_auto] content-center gap-x-3 gap-y-1 rounded-sm px-2 text-left transition-colors duration-120",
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
          className={cx(
            "relative z-1 min-w-0 truncate text-ui transition-colors duration-120",
            selected
              ? "font-medium text-accent"
              : dim
                ? "font-normal text-fg-body"
                : "font-medium text-fg group-hover:text-[color-mix(in_oklab,var(--color-fg)_92%,var(--color-accent))]",
          )}
        >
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
