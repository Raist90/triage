import type { PR } from "../../../lib/types";
import { cx } from "../../../lib/cx";
export function DiffFacts({ pr, diff = false }: { pr: PR; diff?: boolean }) {
  const total = pr.additions + pr.deletions;
  const status = pr.checkStatus;
  return (
    <div
      className={cx(
        "ml-auto flex items-center gap-2 font-mono text-[11px] whitespace-nowrap text-fg-muted tabular-nums",
        diff && "@max-[435px]:hidden",
      )}
    >
      <span className="text-accent">+{pr.additions}</span>
      <span className="text-danger">−{pr.deletions}</span>
      {total > 0 && (
        <span
          aria-hidden
          className="flex h-1.5 w-10.5 overflow-hidden rounded-full bg-danger"
        >
          <span
            className="bg-accent"
            style={{ width: (100 * pr.additions) / total + "%" }}
          />
        </span>
      )}
      {pr.commitCount > 0 && (
        <span className="@max-[620px]:hidden">
          {pr.commitCount} {pr.commitCount === 1 ? "commit" : "commits"}
        </span>
      )}
      {status !== "none" && (
        <span className="flex items-center gap-1 @max-[550px]:hidden">
          <span
            aria-hidden
            className={cx(
              "size-1.5 rounded-full",
              status === "success"
                ? "bg-accent"
                : status === "failure" || status === "error"
                  ? "bg-danger"
                  : "bg-fg-faint",
            )}
          />
          Checks{" "}
          {status === "success"
            ? "passing"
            : status === "failure"
              ? "failing"
              : status}
        </span>
      )}
      <span className="@max-[700px]:hidden">{pr.headSHA.slice(0, 7)}</span>
    </div>
  );
}
