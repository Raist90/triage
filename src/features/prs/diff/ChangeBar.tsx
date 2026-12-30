import { cx } from "../../../lib/cx";

export function ChangeBar({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  const total = additions + deletions;
  if (!total) return null;
  // Keep even a single deletion or addition visible in a large patch.
  const added =
    deletions === 0
      ? 8
      : additions === 0
        ? 0
        : Math.min(7, Math.max(1, Math.round((8 * additions) / total)));
  return (
    <span aria-hidden className="flex gap-0.5">
      {Array.from({ length: 8 }, (_, i) => (
        <span
          key={i}
          className={cx(
            "h-2 w-1 rounded-xs",
            i < added ? "bg-accent" : "bg-danger",
          )}
        />
      ))}
    </span>
  );
}
