import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  isConflict,
  describeError,
  deleteReviewCheckpoint,
  getReviewDelta,
  saveReviewCheckpoint,
} from "../../../lib/api";
import { syncPRHead } from "../../../lib/prRefresh";
import type {
  CheckpointStatus,
  PR,
  PRListResponse,
  PRTabID,
} from "../../../lib/types";
import { useUIStore } from "../../../stores/ui";
import {
  deckOrder,
  isReviewActionable,
  prKey,
  withOwnerSummaries,
} from "../deck";
import { filterPRs } from "../prFilters";

export function useOwnerReview({
  repo,
  number,
  tabID,
  pr,
  status,
  fullDiffReady,
  refresh,
}: {
  repo: string;
  number: number;
  tabID?: PRTabID;
  pr?: PR;
  status?: CheckpointStatus;
  fullDiffReady: boolean;
  refresh: () => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const [fullFor, setFullFor] = useState<string | null>(null);
  const from = status?.checkpoint?.headSHA ?? "";
  const to = pr?.headSHA ?? "";
  const baseSHA = pr?.baseSHA ?? "";
  const baseBranch = pr?.baseBranch ?? "";
  const pair = JSON.stringify([from, to, baseBranch, baseSHA]);
  const comparable = status?.status === "superseded" && !!from && from !== to;
  const showDelta = comparable && fullFor !== pair;
  const delta = useQuery({
    queryKey: ["review-delta", repo, number, from, to, baseBranch, baseSHA],
    enabled: showDelta,
    retry: false,
    queryFn: async () => {
      const result = await getReviewDelta({ repo, number, from, to }).catch(
        (error: unknown) => {
          if (isConflict(error)) void refresh();
          throw error;
        },
      );
      if (
        result.from !== from ||
        result.to !== to ||
        (result.diff &&
          (result.diff.headSHA !== to ||
            result.diff.baseSHA !== baseSHA ||
            result.diff.baseBranch !== baseBranch))
      ) {
        throw new Error(
          "The pull request changed while loading the comparison.",
        );
      }
      return result;
    },
  });
  const fallback = showDelta
    ? (delta.data?.reason ??
      (delta.isError ? describeError(delta.error) : null))
    : status?.status === "superseded" && !comparable
      ? "The target branch changed since your review."
      : null;
  const useDelta = showDelta && !fallback;
  const mutation = useMutation({
    mutationFn: async (undo: boolean) => {
      const options = {
        repo,
        number,
        revision: { headSHA: to, baseBranch, baseSHA },
      };
      if (undo) {
        await deleteReviewCheckpoint(options);
      } else {
        await saveReviewCheckpoint(options);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["pr", repo, number] });
      void queryClient.invalidateQueries({ queryKey: ["prs"] });
    },
    onError: () => {
      void refresh();
    },
  });

  async function mark(advance: boolean) {
    const scope = useUIStore.getState();
    const currentKey = `${repo}#${number}`;
    const list = advance
      ? queryClient.getQueryData<PRListResponse>([
          "prs",
          scope.selectedRepo,
          tabID,
        ])
      : undefined;
    const rows = list
      ? deckOrder(
          withOwnerSummaries(
            filterPRs(list.prs, scope.prFilters),
            list.ownerSummaries,
          ),
          "mine",
          list.viewer.login,
        )
      : [];
    const index = rows.findIndex((row) => prKey(row) === currentKey);
    const next =
      index < 0 ? undefined : rows.slice(index + 1).find(isReviewActionable);
    try {
      await mutation.mutateAsync(false);
    } catch {
      return;
    }
    const latest = useUIStore.getState();
    if (
      next &&
      latest.detailOpen &&
      latest.selectedPR === currentKey &&
      latest.selectedRepo === scope.selectedRepo &&
      latest.activeTabID === scope.activeTabID &&
      latest.prFilters === scope.prFilters
    ) {
      latest.selectPR(prKey(next));
      void syncPRHead(queryClient, next).catch(() => {});
    }
  }

  return {
    status,
    from,
    to,
    comparable,
    useDelta,
    fallback,
    delta,
    pending: mutation.isPending,
    dismissError: mutation.reset,
    error: mutation.isError ? describeError(mutation.error) : null,
    canMark:
      status?.status !== "unavailable" &&
      status?.status !== "current" &&
      /^[0-9a-f]{40}$/.test(to) &&
      !!baseBranch &&
      (useDelta ? Boolean(delta.data?.diff) : fullDiffReady),
    canAdvance: tabID === "mine",
    showFull: () => setFullFor(pair),
    showDelta: () => setFullFor(null),
    mark,
    undo: () => mutation.mutate(true),
  };
}
