import { ChevronDown, Layers } from "lucide-react";
import type { MouseEvent } from "react";
import { cx } from "../../lib/cx";
import { formatRelative } from "../../lib/time";
import {
  isDim,
  reasonFor,
  severityFor,
  type DeckBucketID,
  type DeckPR,
} from "./deck";

type DeckRowProps = {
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
  group?: { key: string; count: number; expanded: boolean };
  collapsedAnchor?: boolean;
  child?: boolean;
  onClick: (event: MouseEvent<HTMLDivElement>) => void;
};

const RAIL: Record<string, string> = {
  blocked: "before:bg-danger",
  warn: "before:bg-fg-muted",
  wait: "before:bg-line-strong",
};

export function DeckRow({
  pr,
  optionId,
  cursor,
  selected,
  tab,
  bucket,
  showRepo,
  group,
  collapsedAnchor = false,
  child = false,
  onClick,
}: DeckRowProps) {
  const dim = !selected && isDim(pr, tab, bucket);

  return (
    <div
      id={optionId}
      role="option"
      aria-selected={selected}
      aria-expanded={group ? group.expanded : undefined}
      data-group-key={group?.key}
      data-collapsed-anchor={collapsedAnchor ? "true" : undefined}
      data-linked-child={child ? "true" : undefined}
      onClick={onClick}
      className={cx(
        "group relative grid h-13 w-full cursor-default grid-cols-[minmax(0,1fr)_auto] content-center gap-x-3 gap-y-1 rounded-sm pr-2 text-left transition-colors duration-120",
        child ? "linked-frame-child pl-6" : "pl-3",
        "before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full",
        selected
          ? "row-selected"
          : cx(
              "hover:bg-surface/70 hover:before:w-[3px]",
              dim
                ? "before:bg-line"
                : RAIL[bucket === "blocked" ? "blocked" : severityFor(pr)],
              cursor && "bg-surface/70 before:w-[3px]",
            ),
      )}
    >
      <span
        className={cx(
          "min-w-0 truncate text-ui transition-colors duration-120",
          dim ? "font-normal text-fg-body" : "font-medium text-fg",
          !selected &&
            "group-hover:text-[color-mix(in_oklab,var(--color-fg)_92%,var(--color-accent))]",
        )}
      >
        {pr.title}
      </span>
      <span className="self-center font-mono text-micro whitespace-nowrap text-fg-faint tabular-nums">
        {formatRelative(pr.updatedAt)}
      </span>
      <span className="col-span-2 flex min-w-0 items-center gap-2 text-meta">
        {showRepo ? (
          <span className="max-w-30 truncate font-mono text-fg-faint">
            {pr.repo}
          </span>
        ) : null}
        <span className="font-mono text-fg-faint tabular-nums">
          #{pr.number}
        </span>
        <span
          title={reasonFor(pr, tab)}
          className={cx(
            "min-w-0 truncate",
            bucket === "re-review" ? "text-accent" : "text-fg-muted",
          )}
        >
          {reasonFor(pr, tab)}
        </span>
        {group ? (
          <span
            data-linked-toggle="true"
            title={
              group.expanded
                ? "Collapse linked pull requests"
                : "Expand linked pull requests"
            }
            className="ml-auto inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[color-mix(in_oklab,var(--color-accent)_28%,var(--color-line-strong))] bg-[color-mix(in_oklab,var(--color-accent)_9%,var(--color-surface))] px-1 font-mono text-micro whitespace-nowrap text-fg-body transition-colors hover:border-[color-mix(in_oklab,var(--color-accent)_55%,var(--color-line-strong))] hover:bg-[color-mix(in_oklab,var(--color-accent)_15%,var(--color-surface))]"
          >
            <Layers className="size-3 text-accent" aria-hidden />
            <span>{group.count} linked</span>
            <ChevronDown
              className={cx(
                "size-3 text-fg-muted transition-transform",
                group.expanded && "rotate-180",
              )}
              aria-hidden
            />
          </span>
        ) : null}
      </span>
    </div>
  );
}
