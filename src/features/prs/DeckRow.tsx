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
          {displayTitle(pr.title)}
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

const COMMIT_TYPE: Record<string, true> = {
  build: true,
  chore: true,
  ci: true,
  docs: true,
  feat: true,
  fix: true,
  perf: true,
  refactor: true,
  revert: true,
  style: true,
  test: true,
  tests: true,
};

/** Drop a conventional-commit prefix and capitalize the subject. */
function displayTitle(title: string): string {
  const match = /^([A-Za-z][A-Za-z0-9-]*)(?:\([^)]*\))?!?:\s+(.+)$/.exec(title);
  const subject =
    match && COMMIT_TYPE[match[1].toLowerCase()] === true
      ? match[2].trim()
      : title;
  return subject.charAt(0).toUpperCase() + subject.slice(1);
}
