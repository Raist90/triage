import { useQuery } from "@tanstack/react-query";
import type { PR } from "../../../lib/types";
import { useUIStore } from "../../../stores/ui";
import { linkedTargets } from "../linked/prLinks";
import { applyOverlays, usePROverlays } from "../prOverlays";
import { prListQueryKey, type DisplayedPRList } from "../prListState";
import { prKey } from "../deck";

export type StackMergeBlocker =
  | { kind: "updated" }
  | { kind: "child-open"; number: number; repo: string }
  | { kind: "parent-merging"; number: number; repo: string };

/**
 * Why a stacked merge must wait: a child has not landed in this branch yet,
 * the PR is holding an older snapshot, or its target PR is still merging.
 */
export function useStackMergeBlocker(
  pr: PR | undefined,
  updated: boolean,
): StackMergeBlocker | null {
  const overlays = usePROverlays();
  const tabID = useUIStore((state) => state.activeTabID) ?? "all";
  const listQuery = useQuery<DisplayedPRList | undefined>({
    queryKey: prListQueryKey(tabID),
    queryFn: () => Promise.resolve(undefined),
    enabled: false,
    staleTime: Infinity,
  });
  if (!pr || pr.state !== "open") return null;
  if (updated) return { kind: "updated" };

  const data = applyOverlays(listQuery.data, overlays);
  const rows = data?.prs ?? [];
  if (rows.length === 0) return null;
  const targets = linkedTargets(rows);
  const key = prKey(pr);

  for (const [childKey, parents] of targets) {
    if (!parents.some((parent) => prKey(parent) === key)) continue;
    const child = rows.find((row) => prKey(row) === childKey);
    if (
      child &&
      (child.state === "open" ||
        child.state === "merging" ||
        child.state === "closing")
    ) {
      return { kind: "child-open", number: child.number, repo: child.repo };
    }
  }

  for (const parent of targets.get(key) ?? []) {
    const row = rows.find((item) => prKey(item) === prKey(parent)) ?? parent;
    if (row.state === "merging" || row.state === "closing") {
      return {
        kind: "parent-merging",
        number: row.number,
        repo: row.repo,
      };
    }
  }
  return null;
}
