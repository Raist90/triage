import { cx } from "../../lib/cx";
import { formatRelative } from "../../lib/time";
import type { DeckPR } from "./deck";
import { TargetLabel } from "./TargetLabel";

export function DeckRow({
  pr,
  optionId,
  cursor,
  selected,
  keyboard,
  targets,
  showDraftLabel = false,
  onClick,
}: {
  pr: DeckPR;
  optionId: string;
  cursor: boolean;
  selected: boolean;
  /** The last input was the keyboard, so the cursor owns the neutral fill. */
  keyboard: boolean;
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
        className="group relative isolate mx-2 flex h-9.5 cursor-pointer items-center gap-[7px] rounded-md px-2"
      >
        <span
          aria-hidden="true"
          className={cx(
            "row-fill inset-px rounded-md",
            selected
              ? "bg-accent/10"
              : keyboard
                ? cursor
                  ? "bg-line"
                  : ""
                : "group-hover:bg-line",
          )}
        />
        <span className="relative z-1 min-w-[4ch] shrink-0 text-right font-mono text-micro text-fg-faint tabular-nums group-aria-selected:text-accent">
          #{pr.number}
        </span>
        <span
          title={pr.title}
          className="relative z-1 min-w-0 flex-1 truncate text-ui font-medium text-fg-body group-aria-selected:text-fg"
        >
          {pr.title}
        </span>
        {showDraftLabel && pr.isDraft && (
          <span className="relative z-1 text-micro text-fg-muted">Draft</span>
        )}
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
