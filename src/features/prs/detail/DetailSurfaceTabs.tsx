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
      className="grid shrink-0 rounded-md border border-line/75 bg-surface p-0.5"
    >
      <div
        role="presentation"
        className="relative grid w-32 grid-cols-[5fr_3fr] @max-[330px]:w-28"
      >
        <span
          aria-hidden
          className={cx(
            "absolute inset-y-0 rounded-sm bg-line tactile motion-safe:transition-[left,right] motion-safe:duration-150",
            diff ? "right-0 left-5/8" : "right-3/8 left-0",
          )}
        />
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
                "relative h-6 rounded-sm font-display text-ui font-medium motion-safe:transition-colors motion-safe:duration-100",
                selected
                  ? "text-fg"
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
    </div>
  );
}
