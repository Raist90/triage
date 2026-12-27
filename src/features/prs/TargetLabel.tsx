import { prKey, type DeckPR } from "./deck";

export function TargetLabel({
  pr,
  targets,
}: {
  pr: DeckPR;
  targets: DeckPR[];
}) {
  const { baseBranch, defaultBranch } = pr;
  if (!baseBranch || baseBranch === defaultBranch) return null;
  if (!defaultBranch && !targets.length) return null;

  const repo = pr.repo.toLowerCase();
  const labels = targets.map((target) =>
    target.repo.toLowerCase() === repo ? `#${target.number}` : prKey(target),
  );
  const title = [
    `Targets ${baseBranch}`,
    ...targets.map((target) => `${prKey(target)} · ${target.title}`),
  ].join("\n");
  return (
    <span
      title={title}
      aria-label={`Based on ${targets.length ? targets.map(prKey).join(", ") : baseBranch}`}
      className="ml-auto max-w-2/5 shrink-0 truncate font-mono text-micro text-fg-muted tabular-nums"
    >
      <span aria-hidden="true" className="text-fg-faint">
        →
      </span>{" "}
      {labels.length ? labels.join(", ") : baseBranch}
    </span>
  );
}
