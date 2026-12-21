import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { describeError, setFindingDismissed } from "../../../lib/api";

export type FindingDismissalController = {
  /** Finding whose dismiss or restore request is in flight. */
  pendingID: string | null;
  /** Last failure, keyed to the finding whose control failed. */
  error: { findingID: string; message: string } | null;
  setDismissed: (findingID: string, dismissed: boolean) => void;
};

/**
 * Dismiss or restore one finding on the current-head review artifact. The
 * server owns the flag; success invalidates the artifact and PR detail so the
 * bar, index and diff re-read it together.
 */
export function useFindingDismissal(
  repo: string,
  number: number,
): FindingDismissalController {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({
      findingID,
      dismissed,
    }: {
      findingID: string;
      dismissed: boolean;
    }) => setFindingDismissed({ repo, number, findingID, dismissed }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["pr-artifact", repo, number, "review"],
      });
      void queryClient.invalidateQueries({ queryKey: ["pr", repo, number] });
    },
  });

  const { mutate } = mutation;
  const setDismissed = useCallback(
    (findingID: string, dismissed: boolean) => {
      mutate({ findingID, dismissed });
    },
    [mutate],
  );

  return useMemo(() => {
    const pendingID = mutation.isPending
      ? (mutation.variables?.findingID ?? null)
      : null;
    const error =
      mutation.isError && mutation.variables
        ? {
            findingID: mutation.variables.findingID,
            message: describeError(mutation.error),
          }
        : null;
    return { pendingID, error, setDismissed };
  }, [
    mutation.isPending,
    mutation.isError,
    mutation.variables,
    mutation.error,
    setDismissed,
  ]);
}
