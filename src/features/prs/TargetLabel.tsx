import { cx } from "../../lib/cx";
import { prKey, type DeckPR } from "./deck";

export function TargetLabel({
  repo,
  targets,
}: {
  repo: string;
  targets: DeckPR[];
}) {
  if (targets.length === 0) return null;
  const title = targets.map(prKey).join(", ");
  const repoKey = repo.toLowerCase();
  const labels = targets.map((pr) =>
    pr.repo.toLowerCase() === repoKey ? `#${pr.number}` : prKey(pr),
  );
  const hasCrossRepoTarget = labels.some((label) => !label.startsWith("#"));
  return (
    <span
      title={`Targets ${title}`}
      aria-label={`Based on ${title}`}
      className={cx(
        "min-w-0 font-mono text-micro text-fg-muted tabular-nums",
        hasCrossRepoTarget
          ? "wrap-anywhere whitespace-normal"
          : "max-w-28 truncate",
      )}
    >
      → {labels.join(", ")}
    </span>
  );
}
