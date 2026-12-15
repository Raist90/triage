import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { getPRCommitDiff } from "../../../lib/api";
import { loadCommitsForHead } from "../../../lib/prRefresh";
import type { PRCommit, PRCommitDiffResponse } from "../../../lib/types";

export type CommitsController = {
  commits: PRCommit[];
  truncated: boolean;
  commitsLoading: boolean;
  commitsError: Error | null;
  retryCommits: () => void;
  activeSHA: string | null;
  selectCommit: (sha: string) => void;
  diff?: PRCommitDiffResponse;
  diffLoading: boolean;
  diffError: Error | null;
  retryDiff: () => void;
};

const EMPTY_COMMITS: PRCommit[] = [];

/**
 * Per-PR commit walkthrough state. Both queries stay idle until the Commits
 * mode is open; the selected commit lives here, not in the store, so it resets
 * per PR mount and follows a moved head. A selection that the current list no
 * longer contains falls back to the first commit without a state effect.
 */
export function useCommits(
  repo: string,
  number: number,
  headSHA: string,
  enabled: boolean,
): CommitsController {
  const queryClient = useQueryClient();
  const [selectedSHA, setSelectedSHA] = useState<string | null>(null);

  const commitsQuery = useQuery({
    queryKey: ["pr-commits", repo, number, headSHA],
    queryFn: () => loadCommitsForHead(queryClient, repo, number, headSHA),
    enabled: enabled && headSHA !== "",
  });

  const list = commitsQuery.data?.commits ?? EMPTY_COMMITS;
  const activeSHA =
    selectedSHA !== null && list.some((commit) => commit.sha === selectedSHA)
      ? selectedSHA
      : (list[0]?.sha ?? null);

  const diffQuery = useQuery({
    queryKey: ["pr-commit-diff", repo, number, activeSHA],
    queryFn: () => getPRCommitDiff({ repo, number, sha: activeSHA ?? "" }),
    enabled: enabled && activeSHA !== null,
  });

  const selectCommit = useCallback((sha: string) => {
    setSelectedSHA(sha);
  }, []);

  const { refetch: refetchCommits } = commitsQuery;
  const { refetch: refetchDiff } = diffQuery;
  const retryCommits = useCallback(() => {
    void refetchCommits();
  }, [refetchCommits]);
  const retryDiff = useCallback(() => {
    void refetchDiff();
  }, [refetchDiff]);

  const commitsLoading = enabled && headSHA !== "" && commitsQuery.isPending;
  const diffLoading = enabled && activeSHA !== null && diffQuery.isPending;
  const truncated = commitsQuery.data?.truncated ?? false;
  const diff = diffQuery.data;
  const commitsError = commitsQuery.error;
  const diffError = diffQuery.error;
  const commitsFailed = commitsQuery.isError;
  const diffFailed = diffQuery.isError;

  return useMemo(
    () => ({
      commits: list,
      truncated,
      commitsLoading,
      commitsError: commitsFailed ? commitsError : null,
      retryCommits,
      activeSHA,
      selectCommit,
      diff,
      diffLoading,
      diffError: diffFailed ? diffError : null,
      retryDiff,
    }),
    [
      list,
      truncated,
      commitsLoading,
      commitsFailed,
      commitsError,
      retryCommits,
      activeSHA,
      selectCommit,
      diff,
      diffLoading,
      diffFailed,
      diffError,
      retryDiff,
    ],
  );
}
