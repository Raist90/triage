import type { PR } from "../../../lib/types";
import { cx } from "../../../lib/cx";
export function DiffFacts({ pr, diff = false }: { pr: PR; diff?: boolean }) {
  const total = pr.additions + pr.deletions;
  const split = total > 0 ? (100 * pr.additions) / total : 0;
  const gapEnd = Math.min(split + 4, (split + 100) / 2);
  const status = pr.checkStatus;
  return (
    <div
      className={cx(
        "ml-auto flex items-center gap-2 text-meta whitespace-nowrap text-fg-muted tabular-nums",
        diff && "@max-[435px]:hidden",
      )}
    >
      <span className="flex items-center gap-[5px] font-mono">
        <span className="text-accent">+{pr.additions}</span>
        <span className="text-danger">−{pr.deletions}</span>
      </span>
      {total > 0 && (
        <span
          aria-hidden
          className="h-1.5 w-10.5 rounded-[1px]"
          style={{
            background:
              pr.deletions === 0
                ? "var(--color-accent)"
                : pr.additions === 0
                  ? "var(--color-danger)"
                  : `linear-gradient(to right, var(--color-accent) ${split}%, transparent ${split}% ${gapEnd}%, var(--color-danger) ${gapEnd}%)`,
          }}
        />
      )}
      {!diff && (
        <>
          {pr.commitCount > 0 && (
            <span className="flex items-center gap-2 @max-[620px]:hidden">
              <FactSeparator />
              {pr.commitCount} {pr.commitCount === 1 ? "commit" : "commits"}
            </span>
          )}
          {status !== "none" && (
            <span className="flex items-center gap-2 @max-[550px]:hidden">
              <FactSeparator />
              <span className="flex items-center gap-1.5">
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
                <span>
                  Checks{" "}
                  {status === "success"
                    ? "passing"
                    : status === "failure"
                      ? "failing"
                      : status}
                </span>
              </span>
            </span>
          )}
          <span className="flex items-center gap-2 font-mono text-micro @max-[700px]:hidden">
            <FactSeparator />
            {pr.headSHA.slice(0, 7)}
          </span>
        </>
      )}
    </div>
  );
}

function FactSeparator() {
  return (
    <span
      aria-hidden
      className="size-0.5 shrink-0 rounded-full bg-line-strong"
    />
  );
}
