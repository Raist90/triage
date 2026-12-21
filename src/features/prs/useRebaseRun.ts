import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { getRebaseRun } from "../../lib/api";
import type { PR, RebaseRun } from "../../lib/types";

export const rebaseKey = ["rebase-run"] as const;

export function useRebaseRun(track = false) {
  return useQuery({
    queryKey: rebaseKey,
    queryFn: getRebaseRun,
    refetchInterval: ({ state }) =>
      track && state.data?.run?.status === "running" ? 1500 : false,
    refetchIntervalInBackground: true,
  });
}

export function runForPR(run: RebaseRun | undefined, pr: PR) {
  if (
    run?.number === pr.number &&
    run.repo.toLowerCase() === pr.repo.toLowerCase() &&
    (run.status === "running" ||
      (run.status === "updated" ? run.headSHA : run.originalHeadSHA) ===
        pr.headSHA)
  ) {
    return run;
  }
}

export function runLabel(run: RebaseRun | undefined) {
  if (run) {
    return {
      running: "Rebasing",
      updated: "Branch updated",
      failed: "Rebase failed",
      unconfirmed: "Update unconfirmed",
    }[run.status];
  }
}

export function invalidateRebasedPR(
  client: QueryClient,
  repo: string,
  number: number,
) {
  void client.invalidateQueries({
    predicate: ({ queryKey: [kind, name, n] }) =>
      kind === "pr" &&
      typeof name === "string" &&
      name.toLowerCase() === repo.toLowerCase() &&
      n === number,
  });
}

export function useRebaseUpdates() {
  const { data } = useRebaseRun(true);
  const client = useQueryClient();
  const { repo, number, startedAt, status } = data?.run ?? {};
  useEffect(() => {
    if (!repo || !number || status === "running") return;
    invalidateRebasedPR(client, repo, number);
    // Let GitHub search catch up before refreshing the deck.
    const timer = window.setTimeout(
      () => void client.invalidateQueries({ queryKey: ["prs"] }),
      1500,
    );
    return () => window.clearTimeout(timer);
  }, [client, repo, number, startedAt, status]);
}
