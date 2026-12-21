import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import {
  addPRDependency,
  describeError,
  removePRDependency,
} from "../../../lib/api";
import type {
  PRDependenciesResponse,
  PRDependency,
  PRDetailResponse,
} from "../../../lib/types";

export type PRDependencyController = {
  add: (input: {
    repo: string;
    number: number;
    rationale: string;
  }) => Promise<boolean>;
  remove: (dependency: PRDependency) => void;
  pending: boolean;
  error: string | null;
};

/**
 * Direct dependency links belong to the open PR. Saving a link replaces the
 * cached detail list and invalidates lists so the Deck group and owner summary
 * follow the same answer.
 */
export function usePRDependencies(
  repo: string,
  number: number,
): PRDependencyController {
  const queryClient = useQueryClient();

  const apply = useCallback(
    (result: PRDependenciesResponse) => {
      queryClient.setQueryData<PRDetailResponse>(
        ["pr", repo, number],
        (current) =>
          current ? { ...current, dependencies: result.dependencies } : current,
      );
      void queryClient.invalidateQueries({ queryKey: ["prs"] });
    },
    [queryClient, repo, number],
  );

  const addMutation = useMutation({
    mutationFn: (input: { repo: string; number: number; rationale: string }) =>
      addPRDependency({
        repo,
        number,
        targetRepo: input.repo,
        targetNumber: input.number,
        rationale: input.rationale,
      }),
    onSuccess: apply,
  });

  const removeMutation = useMutation({
    mutationFn: (dependency: PRDependency) =>
      removePRDependency({
        repo,
        number,
        targetRepo: dependency.repo,
        targetNumber: dependency.number,
      }),
    onSuccess: apply,
  });

  const { mutateAsync: mutateAdd, reset: resetAdd } = addMutation;
  const { reset: resetRemove, mutateAsync: mutateRemoveAsync } = removeMutation;

  const add = useCallback(
    async (input: { repo: string; number: number; rationale: string }) => {
      resetRemove();
      try {
        await mutateAdd(input);
        return true;
      } catch {
        return false;
      }
    },
    [mutateAdd, resetRemove],
  );

  const remove = useCallback(
    (dependency: PRDependency) => {
      resetAdd();
      void mutateRemoveAsync(dependency).catch(() => {});
    },
    [mutateRemoveAsync, resetAdd],
  );

  const error = addMutation.isError
    ? describeError(addMutation.error)
    : removeMutation.isError
      ? describeError(removeMutation.error)
      : null;

  const pending = addMutation.isPending || removeMutation.isPending;

  return useMemo(
    () => ({ add, remove, pending, error }),
    [add, remove, pending, error],
  );
}
