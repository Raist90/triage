import { useQueries, useQuery, type QueryClient } from "@tanstack/react-query";
import { getRebaseRun } from "../../lib/api";
import type { PR, RebaseRun } from "../../lib/types";

export const rebaseKey = (repo: string, number: number) =>
  ["rebase-run", repo.toLowerCase(), number] as const;

export function useRebaseRun(repo: string, number: number, track = false) {
  return useQuery({
    queryKey: rebaseKey(repo, number),
    queryFn: () => getRebaseRun(repo, number),
    refetchInterval: ({ state }) =>
      track && state.data?.run?.status === "running" ? 1500 : false,
    refetchIntervalInBackground: true,
  });
}

export function useRebaseRuns(prs: PR[]) {
  return useQueries({
    queries: prs.map((pr) => ({
      queryKey: rebaseKey(pr.repo, pr.number),
      queryFn: () => getRebaseRun(pr.repo, pr.number),
      refetchInterval: (query: {
        state: { data?: { run?: RebaseRun | null } };
      }) => (query.state.data?.run?.status === "running" ? 1500 : false),
      refetchIntervalInBackground: true,
    })),
  });
}

export function runForPR(
  run: RebaseRun | null | undefined,
  pr: PR,
): RebaseRun | undefined {
  if (
    run?.number === pr.number &&
    run.repo.toLowerCase() === pr.repo.toLowerCase()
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
