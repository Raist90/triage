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
      className="ml-auto inline-flex h-4.5 max-w-1/2 shrink-0 items-center gap-1 rounded-sm bg-fg/5 px-1.5 font-mono text-meta text-fg-muted tabular-nums inset-ring inset-ring-fg/5"
    >
      <span className="shrink-0 font-sans">Base</span>{" "}
      <span className="truncate font-medium text-fg-body">
        {labels.length ? labels.join(", ") : baseBranch}
      </span>
    </span>
  );
}
