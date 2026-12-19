import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { getArtifact } from "../../../lib/api";
import { useLiveRefresh } from "../../../lib/liveRefresh";
import type { ActionArtifact } from "../../../lib/types";

/** Read-only review or explain artifact for one PR. Harness writes arrive on
 * the next live refresh or focus rather than through a push channel. */
export function useArtifact(
  repo: string,
  number: number,
  kind: "review" | "explain",
  enabled: boolean,
): {
  artifact: ActionArtifact | undefined;
  previous: ActionArtifact[] | undefined;
  stale: boolean;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
} {
  // A live re-read must see GitHub's current head, so the next fetch bypasses
  // the server TTLs by reading this flag.
  const liveRefetch = useRef(false);
  const query = useQuery({
    queryKey: ["pr-artifact", repo, number, kind],
    queryFn: () => {
      const refresh = liveRefetch.current;
      liveRefetch.current = false;
      return getArtifact({ repo, number, kind, refresh });
    },
    enabled,
    staleTime: 0,
  });
  useLiveRefresh(enabled, query.data, query.refetch, () => {
    liveRefetch.current = true;
  });
  return {
    artifact: query.data?.artifact,
    previous: query.data?.previous,
    stale: query.data?.stale ?? false,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
