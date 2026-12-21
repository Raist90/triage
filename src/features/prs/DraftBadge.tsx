import { cx } from "../../lib/cx";

/** Quiet draft marker shared by the list row variants. */
export function DraftBadge({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        "shrink-0 rounded-sm border border-line px-1 text-micro tracking-[0.06em] text-fg-faint",
        className,
      )}
    >
      draft
    </span>
  );
}
