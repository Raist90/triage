import { ArrowRight } from "lucide-react";
import { cx } from "../../lib/cx";
import { prKey, type DeckPR } from "./deck";

export function TargetLabel({
  pr,
  targets,
  muted = false,
  onOpen,
}: {
  pr: DeckPR;
  targets: DeckPR[];
  muted?: boolean;
  onOpen?: () => void;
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
  const content = (
    <>
      <ArrowRight aria-hidden="true" className="size-3 shrink-0" />
      <span
        className={cx("truncate", muted ? "text-fg-muted" : "text-fg-body")}
      >
        {labels.length ? labels.join(", ") : baseBranch}
      </span>
    </>
  );
  const className =
    "inline-flex min-w-0 items-center gap-1 font-mono text-meta text-fg-muted tabular-nums";
  if (onOpen)
    return (
      <button
        type="button"
        tabIndex={-1}
        title={title}
        aria-label={`Based on ${prKey(targets[0])}`}
        className={cx(
          className,
          "-my-1 rounded-sm py-1 hover:text-accent hover:underline",
        )}
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        {content}
      </button>
    );
  return (
    <span
      title={title}
      aria-label={`Based on ${targets.length ? targets.map(prKey).join(", ") : baseBranch}`}
      className={className}
    >
      {content}
    </span>
  );
}
