import { ChevronDown, Layers } from "lucide-react";
import { PillToggle } from "../../components/ui";
import { cx } from "../../lib/cx";

/** Accent pill that expands or collapses one linked PR group. */
export function GroupToggle({
  optionId,
  count,
  expanded,
  onToggle,
}: {
  optionId: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <PillToggle
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      aria-expanded={expanded}
      aria-controls={expanded ? `${optionId}-members` : undefined}
      aria-label={`${count} linked pull requests, ${
        expanded ? "expanded" : "collapsed"
      }`}
      title={
        expanded
          ? "Collapse linked pull requests"
          : "Expand linked pull requests"
      }
    >
      <Layers className="size-3 text-accent" aria-hidden />
      <span>{count}</span>
      <ChevronDown
        className={cx(
          "size-3 text-fg-muted transition-transform",
          expanded && "rotate-180",
        )}
        aria-hidden
      />
    </PillToggle>
  );
}
