import { cx } from "../../lib/cx";
import type { PRTabID } from "../../lib/types";
import { formatRelative } from "../../lib/time";
import { reasonFor, severityFor, type DeckPR } from "./deck";

export function DraftRow({
  pr,
  optionId,
  cursor,
  selected,
  tab,
  showRepo,
  onPick,
}: {
  pr: DeckPR;
  optionId: string;
  cursor: boolean;
  selected: boolean;
  tab: PRTabID;
  /** Show the repo name only when the list spans repositories. */
  showRepo: boolean;
  onPick: () => void;
}) {
  const reason = reasonFor(pr, tab);
  return (
    <div role="row">
      <div
        id={optionId}
        role="gridcell"
        aria-selected={selected}
        onClick={onPick}
        className={cx(
          "group relative flex w-full cursor-default flex-wrap items-center gap-x-2 gap-y-1 rounded-sm py-2 pr-2 pl-3 text-left transition-colors duration-120",
          "before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full",
          selected
            ? "row-selected text-fg"
            : cx(
                "text-fg-muted hover:bg-surface/70 hover:text-fg",
                severityFor(pr) === "blocked"
                  ? "before:bg-danger"
                  : "before:bg-line-strong",
                cursor && "bg-surface/70 text-fg",
              ),
        )}
      >
        <span className="shrink-0 rounded-sm border border-line px-1 font-mono text-micro text-fg-faint">
          draft
        </span>
        <span className="min-w-0 flex-1 truncate text-ui transition-colors duration-120 group-hover:text-fg">
          {pr.title}
        </span>
        {showRepo ? (
          <span className="max-w-30 shrink-0 truncate font-mono text-micro text-fg-faint">
            {pr.repo}
          </span>
        ) : null}
        <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
          #{pr.number}
        </span>
        <span className="shrink-0 font-mono text-micro whitespace-nowrap text-fg-faint tabular-nums">
          {formatRelative(pr.updatedAt)}
        </span>
        <span
          className="basis-full truncate text-meta text-fg-muted"
          title={reason}
        >
          {reason}
        </span>
      </div>
    </div>
  );
}
