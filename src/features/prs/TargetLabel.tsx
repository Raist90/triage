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
  return (
    <span
      title={`Targets ${title}`}
      aria-label={`Based on ${title}`}
      className="max-w-28 shrink-0 truncate font-mono text-[11px] text-fg-faint tabular-nums"
    >
      → {labels.join(", ")}
    </span>
  );
}
