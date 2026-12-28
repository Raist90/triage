import type { CheckState, ReviewState } from "../lib/types";
import { CHECK, REVIEW } from "./status";

type StatusProps =
  | { kind: "check"; state: CheckState; withLabel?: boolean }
  | { kind: "review"; state: ReviewState; withLabel?: boolean };

/**
 * Fixed-width status column: icon only in lists, icon + label in detail.
 * Keeps the right edge of every row aligned regardless of state.
 */
export function StatusIcon({ kind, state, withLabel = false }: StatusProps) {
  const style = kind === "check" ? CHECK[state] : REVIEW[state];
  if (!style) {
    return <span className="flex size-3.5 shrink-0" aria-hidden />;
  }

  const { Icon, label, tone } = style;
  return (
    <span
      title={label}
      aria-label={label}
      className={`flex shrink-0 items-center gap-2 ${tone}`}
    >
      <Icon className="size-3.5" aria-hidden />
      {withLabel ? <span className="text-meta">{label}</span> : null}
    </span>
  );
}
