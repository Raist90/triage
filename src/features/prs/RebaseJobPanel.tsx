import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  GitPullRequest,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui";
import {
  checkRebase,
  describeError,
  getRunner,
  startRebase,
} from "../../lib/api";
import { cx } from "../../lib/cx";
import type { PR, RebaseJob } from "../../lib/types";
import { useUIStore } from "../../stores/ui";
import { hasMergeConflicts } from "./deck";
import { canManagePR } from "./detail/usePRMutations";
import { jobForPR, jobLabel, rebaseKey, useRebaseJob } from "./useRebaseJob";

export function RebaseJobPanel({ pr }: { pr: PR }) {
  const client = useQueryClient();
  const settings = useUIStore((s) => s.setSettingsOpen);
  const query = useRebaseJob();
  const action = useMutation({
    mutationFn: async (check: boolean) => {
      if (check) return checkRebase();
      const [owner, repo] = pr.repo.split("/");
      return startRebase(owner, repo, pr.number, pr.headSHA);
    },
    onSuccess: async (data, check) => {
      await client.cancelQueries({ queryKey: rebaseKey });
      client.setQueryData(rebaseKey, data);
      if (check && data.job?.status === query.data?.job?.status) {
        void client.invalidateQueries({ queryKey: ["pr", pr.repo, pr.number] });
        void client.invalidateQueries({ queryKey: ["prs"] });
      }
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: rebaseKey });
      void client.invalidateQueries({ queryKey: ["pr", pr.repo, pr.number] });
    },
  });
  const job = jobForPR(query.data?.job, pr);
  const conflict = hasMergeConflicts(pr);
  const eligible =
    conflict &&
    canManagePR(pr) &&
    !pr.isCrossRepository &&
    pr.headRepo?.toLowerCase() === pr.repo.toLowerCase() &&
    pr.headSHA &&
    pr.baseBranch &&
    pr.branch;
  const runner = useQuery({
    queryKey: ["runner"],
    queryFn: getRunner,
    enabled: Boolean(eligible && !job && query.data?.configured),
  });
  if (!job && !eligible) return null;
  const busy = query.data?.job?.status === "running";
  const running = job?.status === "running";
  const updated = job?.status === "updated";
  const Icon = running ? LoaderCircle : updated ? Check : TriangleAlert;
  const error = action.error ?? query.error;
  return (
    <section
      aria-label="Rebase job"
      className="flex shrink-0 flex-wrap items-start gap-x-4 gap-y-3 border-b border-line bg-surface/55 px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-90 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Icon
            aria-hidden
            className={cx(
              "size-4",
              running
                ? "motion-safe:animate-spin"
                : updated
                  ? "text-accent"
                  : "text-danger",
            )}
          />
          <h2 aria-live="polite" className="text-ui font-medium text-fg">
            {job ? jobLabel(job) : "Merge conflicts with " + pr.baseBranch}
          </h2>
          <span className="truncate font-mono text-meta text-fg-faint">
            {job?.branch ?? pr.branch} → {job?.target ?? pr.baseBranch}
          </span>
          {job ? <Elapsed key={job.startedAt} job={job} /> : null}
        </div>
        {running ? <div className="h-0.5 shimmer rounded-sm bg-line" /> : null}
        <p className="text-meta wrap-anywhere text-fg-muted">
          {job ? (
            job.message ||
            "The runner is working in the background. You can open another PR."
          ) : (
            <>
              Rebase <code>{pr.branch}</code> onto <code>{pr.baseBranch}</code>,
              resolve conflicts with the runner, and force-push only the head
              branch with a lease.
            </>
          )}
        </p>
        {!job && query.data?.configured && runner.data?.executable ? (
          <div className="flex items-center gap-2 text-meta text-fg-faint">
            Runner
            <code className="truncate">
              {[runner.data.executable, ...runner.data.args].join(" ")}
            </code>
          </div>
        ) : null}
        {job && !running && conflict ? (
          <p className="text-meta text-fg-muted">
            GitHub reports merge conflicts with {pr.baseBranch}.
          </p>
        ) : null}
        {busy && !running ? (
          <p className="text-meta text-fg-muted">Another rebase is running.</p>
        ) : null}
        {error ? (
          <p role="alert" className="text-meta text-danger">
            {describeError(error)}
          </p>
        ) : null}
        {job ? (
          <details key={job.startedAt} className="text-meta text-fg-muted">
            <summary className="cursor-pointer hover:text-fg">
              Job details
            </summary>
            <pre className="mt-2 max-h-36 overflow-auto rounded-sm bg-canvas p-2 font-mono text-code wrap-anywhere whitespace-pre-wrap">
              {job.log || "No output yet."}
            </pre>
          </details>
        ) : null}
      </div>
      {query.isError ? (
        <Button variant="outline" onClick={() => void query.refetch()}>
          Refresh status
        </Button>
      ) : job?.status === "unconfirmed" || job?.status === "failed" ? (
        <Button
          disabled={action.isPending}
          variant="outline"
          onClick={() => action.mutate(true)}
        >
          Refresh PR
        </Button>
      ) : null}
      {!query.isError &&
      job?.status !== "unconfirmed" &&
      eligible &&
      !running &&
      (!updated || pr.headSHA !== job.originalHeadSHA) &&
      query.data ? (
        query.data.configured ? (
          <Button
            variant="primary"
            disabled={busy || action.isPending}
            onClick={() => action.mutate(false)}
          >
            <GitPullRequest className="size-3.5" aria-hidden />
            {job?.status === "failed"
              ? "Try again"
              : "Rebase and update branch"}
          </Button>
        ) : (
          <Button variant="outline" onClick={() => settings(true)}>
            Set up a runner in Settings
          </Button>
        )
      ) : null}
    </section>
  );
}

function Elapsed({ job }: { job: RebaseJob }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (job.status !== "running") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [job.status]);
  const seconds = Math.max(
    0,
    Math.floor(
      ((job.finishedAt ? Date.parse(job.finishedAt) : now) -
        Date.parse(job.startedAt)) /
        1000,
    ),
  );
  return (
    <span className="ml-auto font-mono text-meta text-fg-faint tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
