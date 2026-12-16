import { useQuery } from "@tanstack/react-query";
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
): { artifact: ActionArtifact | undefined; stale: boolean } {
  const query = useQuery({
    queryKey: ["pr-artifact", repo, number, kind],
    queryFn: () => getArtifact({ repo, number, kind }),
    enabled,
    staleTime: 0,
  });
  useLiveRefresh(enabled, query.data, query.refetch);
  return {
    artifact: query.data?.artifact,
    stale: query.data?.stale ?? false,
  };
}
