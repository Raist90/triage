import { X } from "lucide-react";
import { Button, Chip } from "../../components/ui";
import type { FilterChip } from "./prFilters";

type PRFilterChipsProps = {
  chips: FilterChip[];
  onRemove: (chip: FilterChip) => void;
  onClear: () => void;
};

/** Applied facet filters, one removable chip each. Hidden when nothing applies. */
export function PRFilterChips({
  chips,
  onRemove,
  onClear,
}: PRFilterChipsProps) {
  if (chips.length === 0) return null;

  return (
    <div className="flex min-h-9 shrink-0 items-center gap-1 px-3 py-1">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {chips.map((chip) => (
          <Chip
            key={chip.key}
            active
            onClick={() => onRemove(chip)}
            aria-label={`Remove filter: ${chip.label}`}
          >
            <span
              className={
                chip.section === "authors" || chip.section === "repos"
                  ? "font-mono"
                  : undefined
              }
            >
              {chip.label}
            </span>
            <X className="size-3 text-fg-faint" aria-hidden />
          </Chip>
        ))}
      </div>
      <Button
        variant="ghost"
        onClick={onClear}
        className="shrink-0 px-2 text-meta text-fg-faint hover:bg-transparent hover:text-fg"
      >
        Clear
      </Button>
    </div>
  );
}
