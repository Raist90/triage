import { cx } from "../../lib/cx";
import { formatRelative } from "../../lib/time";
import type { DeckPR } from "./deck";
import { TargetLabel } from "./TargetLabel";

export function DeckRow({
  pr,
  optionId,
  cursor,
  selected,
  targets,
  onClick,
}: {
  pr: DeckPR;
  optionId: string;
  cursor: boolean;
  selected: boolean;
  targets?: DeckPR[];
  onClick: () => void;
}) {
  return (
    <div role="row">
      <div
        id={optionId}
        role="gridcell"
        aria-selected={selected}
        onClick={onClick}
        className="group relative isolate mx-2 flex h-10 cursor-default items-center gap-2 rounded-md px-2"
      >
        <span
          aria-hidden="true"
          className={cx(
            "row-fill rounded-md",
            selected
              ? "bg-accent/10"
              : cursor
                ? "bg-surface/60"
                : "group-hover:bg-surface/60",
          )}
        />
        <span className="relative z-1 shrink-0 font-mono text-micro text-fg-faint tabular-nums">
          #{pr.number}
        </span>
        <span
          title={pr.title}
          className="relative z-1 min-w-0 flex-1 truncate text-ui font-medium text-fg"
        >
          {pr.title}
        </span>
        <span className="relative z-1 flex shrink-0 items-center gap-2">
          {targets && <TargetLabel repo={pr.repo} targets={targets} />}
          <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
            {formatRelative(pr.updatedAt)}
          </span>
        </span>
      </div>
    </div>
  );
}
