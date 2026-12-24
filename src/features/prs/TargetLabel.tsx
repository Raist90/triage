import { Fragment } from "react";
import { prKey, type DeckPR } from "./deck";

export function TargetLabel({ targets }: { targets: DeckPR[] }) {
  if (targets.length === 0) return null;
  const title = targets.map(prKey).join(", ");
  return (
    <span
      title={`Targets ${title}`}
      aria-label={`Based on ${title}`}
      className="max-w-28 min-w-0 truncate font-mono text-micro text-fg-muted tabular-nums"
    >
      →{" "}
      {targets.map((pr, index) => (
        <Fragment key={prKey(pr)}>
          {index > 0 ? ", " : null}#{pr.number}
        </Fragment>
      ))}
    </span>
  );
}
