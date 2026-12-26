import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { isConflict, describeError, getReviewDelta } from "../../../lib/api";
import type { CheckpointStatus, PR } from "../../../lib/types";
export function useOwnerReview({
  repo,
  number,
  pr,
  status,
  refresh,
}: {
  repo: string;
  number: number;
  pr?: PR;
  status?: CheckpointStatus;
  refresh: () => Promise<unknown>;
}) {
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
  return {
    status,
    from,
    to,
    comparable,
    useDelta,
    fallback,
    delta,
    showFull: () => setFullFor(pair),
    showDelta: () => setFullFor(null),
  };
}
