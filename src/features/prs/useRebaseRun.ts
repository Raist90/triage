import {
  queryOptions,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { getPRs, getRebaseRun } from "../../lib/api";
import { refreshOpenPR } from "../../lib/prRefresh";
import type { PR, RebaseRun } from "../../lib/types";

export const rebaseKey = (repo: string, number: number) =>
  ["rebase-run", repo.toLowerCase(), number] as const;

function rebaseRunQuery(repo: string, number: number) {
  return queryOptions({
    queryKey: rebaseKey(repo, number),
    queryFn: () => getRebaseRun(repo, number),
    refetchInterval: (query) =>
      query.state.data?.run?.status === "running" ? 1500 : false,
  });
}

export function useRebaseRun(repo: string, number: number, track = false) {
  return useQuery({
    ...rebaseRunQuery(repo, number),
    refetchInterval: ({ state }) =>
      track && state.data?.run?.status === "running" ? 1500 : false,
  });
}

export function useRebaseRuns(prs: PR[]) {
  return useQueries({
    queries: prs.map((pr) => rebaseRunQuery(pr.repo, pr.number)),
  });
}

export function runForPR(
  run: RebaseRun | null | undefined,
  pr: PR,
): NonNullable<RebaseRun> | undefined {
  if (
    run?.number === pr.number &&
    run.repo.toLowerCase() === pr.repo.toLowerCase() &&
    (run.headSHA === pr.headSHA ||
      run.status === "running" ||
      run.status === "succeeded")
  ) {
    return run;
  }
}

export function runLabel(run: RebaseRun | null | undefined) {
  if (run) {
    return {
      running: "Rebasing",
      succeeded: "Rebase finished",
      failed: "Rebase failed",
      lost: "Rebase lost",
    }[run.status];
  }
}

const seenRunning = new Set<string>();
const handledExits = new Set<string>();

/**
 * Refreshes GitHub once when a rebase run that was observed running exits.
 * Keep this at list level as well as in the panel so leaving the PR does not
 * skip the post-exit refresh.
 */
export function useRebaseExitRefresh(
  runs: Array<RebaseRun | null | undefined>,
) {
  const client = useQueryClient();
  useEffect(() => {
    const finished: NonNullable<RebaseRun>[] = [];
    for (const run of runs) {
      if (!run) continue;
      if (run.status === "running") {
        seenRunning.add(run.runID);
        continue;
      }
      if (seenRunning.has(run.runID) && !handledExits.has(run.runID)) {
        handledExits.add(run.runID);
        finished.push(run);
      }
    }
    if (finished.length > 0) {
      void refreshAfterRebaseExit(client, finished);
    }
  }, [client, runs]);
}

async function refreshAfterRebaseExit(
  client: QueryClient,
  runs: NonNullable<RebaseRun>[],
) {
  const seenLists = new Set<string>();
  for (const query of client.getQueryCache().findAll({
    queryKey: ["prs"],
    type: "active",
  })) {
    const [, repo, tab] = query.queryKey;
    if (
      (typeof repo !== "string" && repo !== null) ||
      typeof tab !== "string"
    ) {
      continue;
    }
    const key = `${repo ?? ""}:${tab}`;
    if (seenLists.has(key)) continue;
    seenLists.add(key);
    try {
      const data = await getPRs({ tab, repo, refresh: true });
      client.setQueryData(query.queryKey, data);
    } catch {
      // The live refresh will retry; the exit must not surface a failed poll.
    }
  }
  const activeDetails = client.getQueryCache().findAll({
    queryKey: ["pr"],
    type: "active",
  });
  const seenDetails = new Set<string>();
  for (const run of runs) {
    for (const query of activeDetails) {
      const [, repo, number] = query.queryKey;
      if (
        typeof repo !== "string" ||
        number !== run.number ||
        repo.toLowerCase() !== run.repo.toLowerCase()
      ) {
        continue;
      }
      const key = `${repo.toLowerCase()}#${run.number}`;
      if (seenDetails.has(key)) continue;
      seenDetails.add(key);
      try {
        await refreshOpenPR(client, repo, run.number);
      } catch {
        // The detail keeps its previous answer until the next manual refresh.
      }
    }
  }
}
