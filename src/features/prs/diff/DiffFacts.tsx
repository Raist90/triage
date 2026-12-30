import { prIssueLabel } from "../deck";
import { ChangeBar } from "./ChangeBar";
import type { PR } from "../../../lib/types";
import { cx } from "../../../lib/cx";

export function DiffFacts({ pr, diff = false }: { pr: PR; diff?: boolean }) {
  const { label: issues, combined } = prIssueLabel(pr);
  const status = pr.checkStatus;
  const label =
    issues ||
    (!diff &&
      status !== "none" &&
      (status === "success" ? "Checks passing" : `Checks ${status}`));
  return (
    <div
      className={cx(
        "ml-auto flex flex-wrap items-center justify-end gap-2 text-meta whitespace-nowrap text-fg-muted tabular-nums",
        diff && !issues && "@max-[435px]:hidden",
      )}
    >
      <span
        className={cx(
          "flex items-center gap-[5px] font-mono",
          issues && "@max-[430px]:hidden",
        )}
      >
        <span className="text-accent">+{pr.additions}</span>
        <span className="text-danger">−{pr.deletions}</span>
      </span>
      <span className={cx("contents", issues && "@max-[590px]:hidden")}>
        <ChangeBar additions={pr.additions} deletions={pr.deletions} />
      </span>
      {!diff && pr.commitCount > 0 && (
        <span
          className={cx(
            "flex items-center gap-2",
            combined ? "@max-[750px]:hidden" : "@max-[620px]:hidden",
          )}
        >
          <FactSeparator />
          {pr.commitCount} {pr.commitCount === 1 ? "commit" : "commits"}
        </span>
      )}
      {label && (
        <span
          className={cx(
            "flex min-w-0 items-center gap-1.5 whitespace-normal",
            !issues && "@max-[550px]:hidden",
          )}
        >
          <span
            aria-hidden
            className={cx(
              "size-1.5 shrink-0 rounded-full",
              issues
                ? "bg-danger"
                : status === "success"
                  ? "bg-accent"
                  : "bg-fg-faint",
            )}
          />
          <span>{label}</span>
        </span>
      )}
      {!diff && (
        <span
          className={cx(
            "flex items-center gap-2 font-mono text-micro",
            combined ? "@max-[830px]:hidden" : "@max-[700px]:hidden",
          )}
        >
          <FactSeparator />
          {pr.headSHA.slice(0, 7)}
        </span>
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
