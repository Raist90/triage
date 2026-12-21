import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import { cx } from "../../lib/cx";
import type { RebaseJob } from "../../lib/types";
import { jobLabel } from "./useRebaseJob";

export function RebaseReason({ job }: { job: RebaseJob }) {
  const Icon =
    job.status === "running"
      ? LoaderCircle
      : job.status === "updated"
        ? Check
        : TriangleAlert;
  return (
    <span
      className={cx(
        job.status === "updated" && "text-accent",
        job.status === "failed" && "text-danger",
      )}
    >
      <Icon
        aria-hidden
        className={cx(
          "mr-1 inline size-3.5",
          job.status === "running" && "motion-safe:animate-spin",
        )}
      />
      {jobLabel(job)}
      {job.status === "failed" && job.message ? " · " + job.message : null}
    </span>
  );
}
