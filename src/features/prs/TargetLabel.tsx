import { ArrowRight } from "lucide-react";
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
      className="inline-flex min-w-0 items-center gap-1 font-mono text-meta text-fg-muted tabular-nums"
    >
      <ArrowRight aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate text-fg-body">
        {labels.length ? labels.join(", ") : baseBranch}
      </span>
    </span>
  );
}
