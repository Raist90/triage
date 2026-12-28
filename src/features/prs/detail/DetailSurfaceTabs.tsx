import { cx } from "../../../lib/cx";
export function DetailSurfaceTabs({
  id,
  diff,
  onChange,
}: {
  id: string;
  diff: boolean;
  onChange: (diff: boolean) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Pull request view"
      className="flex rounded-md border border-line/75 bg-surface p-0.5"
    >
      {["Overview", "Diff"].map((label, i) => {
        const selected = diff === (i === 1);
        return (
          <button
            key={label}
            type="button"
            role="tab"
            id={id + label}
            aria-controls={id + label + "Panel"}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={cx(
              "h-6 rounded-sm px-2.5 text-ui font-medium motion-safe:transition-colors motion-safe:duration-100 @max-[330px]:px-1.5",
              selected
                ? "bg-line text-fg tactile"
                : "text-fg-muted hover:bg-raised hover:text-fg",
            )}
            onClick={() => onChange(i === 1)}
            onKeyDown={(e) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
                return;
              e.preventDefault();
              const next =
                e.key === "Home" ? false : e.key === "End" ? true : i === 0;
              onChange(next);
              document
                .getElementById(id + (next ? "Diff" : "Overview"))
                ?.focus();
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
