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
  showDraftLabel = false,
  onClick,
}: {
  pr: DeckPR;
  optionId: string;
  cursor: boolean;
  selected: boolean;
  showDraftLabel?: boolean;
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
        className={cx(
          "mx-2 flex h-10 cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-left text-ui font-medium text-fg-body hover:text-fg",
          selected ? "bg-accent/10" : "hover:bg-raised",
          cursor &&
            "group-focus-visible/grid:outline group-focus-visible/grid:-outline-offset-1 group-focus-visible/grid:outline-accent/45",
        )}
      >
        <span className="min-w-[4ch] shrink-0 text-right font-mono text-micro font-normal text-fg-muted tabular-nums">
          #{pr.number}
        </span>
        <span title={pr.title} className="min-w-0 flex-1 truncate">
          {pr.title}
        </span>
        {showDraftLabel && pr.isDraft && (
          <span className="text-micro font-normal text-fg-muted">Draft</span>
        )}
        <span className="flex shrink-0 items-center gap-2 font-normal">
          {targets && <TargetLabel repo={pr.repo} targets={targets} />}
          <span className="shrink-0 font-mono text-micro text-fg-muted tabular-nums">
            {formatRelative(pr.updatedAt)}
          </span>
        </span>
      </div>
    </div>
  );
}
