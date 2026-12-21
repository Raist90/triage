import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, GitPullRequest, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui";
import { describeError, startRebaseRun } from "../../lib/api";
import { cx } from "../../lib/cx";
import type { Config, PR } from "../../lib/types";
import { hasMergeConflicts } from "./deck";
import {
  invalidateRebasedPR,
  rebaseKey,
  runForPR,
  runLabel,
  useRebaseRun,
} from "./useRebaseRun";

export function RebasePanel({ pr }: { pr: PR }) {
  const client = useQueryClient();
  const query = useRebaseRun(pr.repo, pr.number, true);
  const run = runForPR(query.data?.run, pr);
  const running = run?.status === "running";
  const succeeded = run?.status === "succeeded";
  const failed = run?.status === "failed";
  const busy = query.data?.run?.status === "running";
  const hasRepoPath = client
    .getQueryData<Config>(["config"])
    ?.repos.some(
      ({ owner, name, hasRepoPath }) =>
        hasRepoPath &&
        `${owner}/${name}`.toLowerCase() === pr.repo.toLowerCase(),
    );
  const eligible =
    hasRepoPath &&
    pr.state === "open" &&
    pr.viewerLogin &&
    pr.viewerLogin.toLowerCase() === pr.author.toLowerCase() &&
    pr.headRepo?.toLowerCase() === pr.repo.toLowerCase() &&
    pr.branch &&
    pr.baseBranch &&
    hasMergeConflicts(pr);
  const action = useMutation({
    mutationFn: () => startRebaseRun(pr.repo, pr.number, pr.headSHA),
    onMutate: async () => {
      await client.cancelQueries({ queryKey: rebaseKey(pr.repo, pr.number) });
    },
    onSuccess: (result) => {
      client.setQueryData(rebaseKey(pr.repo, pr.number), result);
    },
    onError: () =>
      void client.invalidateQueries({
        queryKey: rebaseKey(pr.repo, pr.number),
      }),
  });

  const startedAt = run?.startedAt;
  const status = run?.status;
  useEffect(() => {
    if (!startedAt || !status || status === "running") return;
    invalidateRebasedPR(client, pr.repo, pr.number);
    // Let GitHub search catch up before refreshing the deck.
    const timer = window.setTimeout(
      () => void client.invalidateQueries({ queryKey: ["prs"] }),
      1500,
    );
    return () => window.clearTimeout(timer);
  }, [client, pr.repo, pr.number, startedAt, status]);

  if (!run && !eligible) return null;

  const Icon = running ? LoaderCircle : succeeded ? Check : AlertCircle;
  return (
    <section
      aria-label="Conflict resolution"
      className="flex shrink-0 flex-wrap items-start gap-3 border-b border-line bg-surface px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cx(
              "flex size-5 shrink-0 items-center justify-center rounded-full border border-line-strong",
              succeeded
                ? "text-accent"
                : failed
                  ? "text-danger"
                  : "text-fg-muted",
            )}
          >
            <Icon
              aria-hidden
              className={cx("size-3", running && "motion-safe:animate-spin")}
            />
          </span>
          <h2 aria-live="polite" className="text-ui font-medium text-fg">
            {runLabel(run) ?? `Merge conflicts with ${pr.baseBranch}`}
          </h2>
          <code className="max-w-full truncate rounded-sm border border-line bg-canvas px-1 text-meta text-fg-muted">
            {run?.branch ?? pr.branch} → {run?.baseBranch ?? pr.baseBranch}
          </code>
          {running ? (
            <Elapsed key={run.startedAt} startedAt={run.startedAt} />
          ) : null}
        </div>
        <p className="text-meta wrap-anywhere text-fg-muted">
          {run
            ? running
              ? "Codex is rebasing in the background. You can open another PR."
              : succeeded
                ? "Codex exited successfully. Refresh the PR to see GitHub's result."
                : failed
                  ? run.exitCode !== undefined
                    ? `Codex exited with code ${run.exitCode}.`
                    : "Codex exited unsuccessfully."
                  : "The runner stopped without recording an exit code."
            : "Codex will rebase onto the base branch, resolve conflicts, and force-push the PR head with a lease. It runs with your local Git access."}
        </p>
        {running ? <div className="h-0.5 shimmer rounded-sm bg-line" /> : null}
        {run ? (
          <details key={run.startedAt} className="text-meta text-fg-muted">
            <summary className="cursor-pointer hover:text-fg">
              Job details
            </summary>
            {run.sessionID ? (
              <p className="mt-2 wrap-anywhere">
                Codex session <code>{run.sessionID}</code>
              </p>
            ) : null}
            <pre className="mt-2 max-h-36 overflow-auto rounded-sm bg-canvas p-2 text-code wrap-anywhere whitespace-pre-wrap">
              {run.log || "No output yet."}
            </pre>
          </details>
        ) : (
          <p className="text-meta text-fg-faint">
            Runner <code>Codex · GPT-6.2 Sol</code>
          </p>
        )}
        {action.error || query.error ? (
          <p role="alert" className="text-meta text-danger">
            {describeError(action.error ?? query.error)}
          </p>
        ) : null}
      </div>
      <div className="ml-auto flex flex-wrap gap-2">
        {query.isError ? (
          <Button variant="outline" onClick={() => void query.refetch()}>
            Refresh status
          </Button>
        ) : null}
        {eligible && (!run || run.status !== "running") ? (
          <Button
            variant="primary"
            disabled={!query.data || busy || action.isPending}
            onClick={() => action.mutate()}
          >
            <GitPullRequest aria-hidden className="size-3" />
            {busy
              ? "Rebase running"
              : run
                ? "Try again"
                : "Rebase and update branch"}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function Elapsed({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  return (
    <span className="ml-auto font-mono text-meta text-fg-faint tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
