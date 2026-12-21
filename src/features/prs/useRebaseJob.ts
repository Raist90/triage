import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { getRebaseJob } from "../../lib/api";
import type { PR, RebaseJob } from "../../lib/types";

export const rebaseKey = ["rebase-job"] as const;

export function jobForPR(job: RebaseJob | undefined, pr: PR) {
  return job &&
    job.number === pr.number &&
    `${job.owner}/${job.repo}`.toLowerCase() === pr.repo.toLowerCase()
    ? job
    : undefined;
}

// The list stays mounted across navigation and fullscreen. Only that observer
// polls and refreshes the affected PR, even when another detail is open.
export function useRebaseJob(list = false) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: rebaseKey,
    queryFn: () => getRebaseJob(),
    refetchOnWindowFocus: "always",
    refetchInterval: ({ state }) =>
      list && state.data?.job?.status === "running" ? 2000 : false,
  });
  const job = query.data?.job;
  const refreshed = useRef("");
  useEffect(() => {
    if (!list || !job || job.status === "running") return;
    const key = `${job.startedAt}-${job.status}`;
    if (refreshed.current === key) return;
    refreshed.current = key;
    const repo = `${job.owner}/${job.repo}`.toLowerCase();
    void client.invalidateQueries({
      predicate: ({ queryKey: [kind, name, n] }) =>
        kind === "pr" &&
        typeof name === "string" &&
        name.toLowerCase() === repo &&
        n === job.number,
    });
    // Give GitHub search time to catch up with the branch update.
    window.setTimeout(
      () => void client.invalidateQueries({ queryKey: ["prs"] }),
      1500,
    );
  }, [client, list, job]);
  return query;
}

export function jobLabel(job: RebaseJob) {
  switch (job.status) {
    case "updated":
      return "Branch updated";
    case "running":
      return "Rebasing";
    case "failed":
      return "Rebase failed";
    default:
      return "Update unconfirmed";
  }
}
