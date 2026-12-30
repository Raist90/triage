import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { closePR, describeError, mergePR, setPRDraft } from "../../../lib/api";
import type { PR, PRDetailResponse } from "../../../lib/types";
import { useUIStore } from "../../../stores/ui";
import {
  applyPRPatch,
  clearPROverlay,
  patchPRDetail,
  settlePROverlay,
} from "../prOverlays";
import { refreshAfterMerge } from "../prListState";
import { pinSettledPR } from "../prSettled";

type PRStateAction = "draft" | "merge" | "close";

export type PRMutationController = {
  pending: boolean;
  /** Action currently in flight, so only that control reads as busy. */
  submitting: PRStateAction | null;
  error: string | null;
  /** A safety message, such as the head moving while merge was confirmed. */
  notice: string | null;
  /** Which confirmation bar is open, or null when none is. */
  confirming: "merge" | "close" | null;
  /** Head the open merge confirmation pinned, or null. */
  confirmedSHA: string | null;
  openMergeConfirm: (sha: string) => void;
  openCloseConfirm: () => void;
  closeConfirm: () => void;
  /** Close a merge confirmation whose head changed under it. */
  mergeHeadMoved: () => void;
  toggleDraft: (draft: boolean) => void;
  merge: () => void;
  close: () => void;
};

/**
 * Draft, merge and close mutations update the detail and every list on the
 * same frame through an overlay. A failed request drops the overlay, which
 * restores the prior row and detail; a successful one folds the change into
 * the cached base before clearing it.
 */
export function usePRMutations(
  repo: string,
  number: number,
): PRMutationController {
  const queryClient = useQueryClient();
  const key = `${repo}#${number}`;
  const [confirming, setConfirming] = useState<"merge" | "close" | null>(null);
  const [confirmedSHA, setConfirmedSHA] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const setPRActionActive = useUIStore((state) => state.setPRActionActive);

  const refreshDetail = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["pr", repo, number] });
  }, [queryClient, repo, number]);

  const closeConfirm = useCallback(() => {
    setConfirming(null);
    setConfirmedSHA(null);
  }, []);

  const mergeHeadMoved = useCallback(() => {
    setConfirming(null);
    setConfirmedSHA(null);
    setNotice(
      "The pull request changed before the merge. Review the new commit.",
    );
  }, []);

  const draftMutation = useMutation({
    mutationFn: ({ draft }: { draft: boolean; token: number }) =>
      setPRDraft({ repo, number, draft }),
    onSuccess: (_result, { token }) => {
      settlePROverlay(queryClient, key, token);
      refreshDetail();
    },
    onError: (_error, { token }) => {
      clearPROverlay(queryClient, key, token);
      refreshDetail();
    },
  });

  const pinCompleted = useCallback(
    (token: number, pr: PR, state: "merged" | "closed") => {
      const settled = { ...pr, state };
      patchPRDetail(queryClient, key, { state });
      clearPROverlay(queryClient, key, token);
      pinSettledPR(
        queryClient,
        useUIStore.getState().activeTabID ?? "",
        settled,
      );
      refreshDetail();
      if (state === "merged") void refreshAfterMerge(queryClient, settled);
    },
    [queryClient, key, refreshDetail],
  );

  const mergeMutation = useMutation({
    mutationFn: ({ sha }: { sha: string; token: number; pr: PR | undefined }) =>
      mergePR({ repo, number, sha }),
    onSuccess: (_result, { token, pr }) => {
      setConfirming(null);
      setConfirmedSHA(null);
      if (pr) pinCompleted(token, pr, "merged");
      else {
        clearPROverlay(queryClient, key, token);
        refreshDetail();
      }
    },
    // A rejected merge can mean the head moved. Drop the pending state, then refresh
    // so the next attempt pins the new SHA instead of repeating the conflict.
    onError: (_error, { token }) => {
      clearPROverlay(queryClient, key, token);
      refreshDetail();
    },
  });

  const closeMutation = useMutation({
    mutationFn: ({ token }: { token: number; pr: PR | undefined }) => {
      // The token rides with the variables so both callbacks settle the same
      // optimistic overlay that this action installed.
      void token;
      return closePR({ repo, number });
    },
    onSuccess: (_result, { token, pr }) => {
      setConfirming(null);
      setConfirmedSHA(null);
      if (pr) pinCompleted(token, pr, "closed");
      else {
        clearPROverlay(queryClient, key, token);
        refreshDetail();
      }
    },
    onError: (_error, { token }) => {
      clearPROverlay(queryClient, key, token);
      refreshDetail();
    },
  });

  // Destructured so the callbacks depend on the stable mutation functions,
  // not on the result objects TanStack rebuilds every render.
  const { reset: resetDraft, mutate: mutateDraft } = draftMutation;
  const { reset: resetMerge, mutate: mutateMerge } = mergeMutation;
  const { reset: resetClose, mutate: mutateClose } = closeMutation;

  const openMergeConfirm = useCallback(
    (sha: string) => {
      resetDraft();
      resetMerge();
      resetClose();
      setNotice(null);
      setConfirmedSHA(sha);
      setConfirming("merge");
    },
    [resetDraft, resetMerge, resetClose],
  );

  const openCloseConfirm = useCallback(() => {
    resetDraft();
    resetMerge();
    resetClose();
    setNotice(null);
    setConfirmedSHA(null);
    setConfirming("close");
  }, [resetDraft, resetMerge, resetClose]);

  const toggleDraft = useCallback(
    (draft: boolean) => {
      resetMerge();
      resetClose();
      resetDraft();
      setNotice(null);
      const token = applyPRPatch(queryClient, key, {
        isDraft: draft,
        updatedAt: new Date().toISOString(),
      });
      mutateDraft({ draft, token });
    },
    [queryClient, key, resetDraft, resetMerge, resetClose, mutateDraft],
  );

  // Cache settlement above still runs if the user leaves this PR while GitHub
  // answers, so the pinned row and list refresh do not depend on the detail.
  const merge = useCallback(() => {
    if (!confirmedSHA) return;
    const pr = queryClient.getQueryData<PRDetailResponse>([
      "pr",
      repo,
      number,
    ])?.pr;
    const token = applyPRPatch(queryClient, key, { state: "merging" });
    mutateMerge({ sha: confirmedSHA, token, pr });
  }, [confirmedSHA, queryClient, repo, number, key, mutateMerge]);

  const close = useCallback(() => {
    const pr = queryClient.getQueryData<PRDetailResponse>([
      "pr",
      repo,
      number,
    ])?.pr;
    const token = applyPRPatch(queryClient, key, { state: "closing" });
    mutateClose({ token, pr });
  }, [queryClient, repo, number, key, mutateClose]);

  let error: string | null = null;
  if (draftMutation.isError) {
    error = describeError(draftMutation.error);
  } else if (mergeMutation.isError) {
    error = describeError(mergeMutation.error);
  } else if (closeMutation.isError) {
    error = describeError(closeMutation.error);
  }

  const pending =
    draftMutation.isPending ||
    mergeMutation.isPending ||
    closeMutation.isPending;

  const actionActive = confirming !== null || pending;
  useEffect(() => {
    if (!actionActive) return undefined;
    setPRActionActive(true);
    return () => setPRActionActive(false);
  }, [actionActive, setPRActionActive]);

  let submitting: PRStateAction | null = null;
  if (draftMutation.isPending) {
    submitting = "draft";
  } else if (mergeMutation.isPending) {
    submitting = "merge";
  } else if (closeMutation.isPending) {
    submitting = "close";
  }

  // A stable controller keeps the detail context from waking its consumers
  // when an unrelated pane render asks for the same mutation state again.
  return useMemo(
    () => ({
      pending,
      submitting,
      error,
      notice,
      confirming,
      confirmedSHA,
      openMergeConfirm,
      openCloseConfirm,
      closeConfirm,
      mergeHeadMoved,
      toggleDraft,
      merge,
      close,
    }),
    [
      pending,
      submitting,
      error,
      notice,
      confirming,
      confirmedSHA,
      openMergeConfirm,
      openCloseConfirm,
      closeConfirm,
      mergeHeadMoved,
      toggleDraft,
      merge,
      close,
    ],
  );
}
