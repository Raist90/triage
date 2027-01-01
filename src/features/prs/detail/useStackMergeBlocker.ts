import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import type { PR, PRTabID } from "../../../lib/types";
import { linkedTargets } from "../linked/prLinks";
import { applyOverlays, usePROverlays } from "../prOverlays";
import { prListQueryKey, type DisplayedPRList } from "../prListState";
import { prKey } from "../deck";

export type StackMergeBlocker =
  | { kind: "updated" }
  | { kind: "child-open"; number: number; repo: string }
  | { kind: "parent-merging"; number: number; repo: string };

/** Every loaded list can hold a stack relation, not only the active tab. */
const LIST_TABS: PRTabID[] = ["mine", "review", "all"];

/**
 * Why a stacked merge must wait: a child has not landed in this branch yet,
 * the PR is holding an older snapshot, or its target PR is still merging.
 */
export function useStackMergeBlocker(
  pr: PR | undefined,
  updated: boolean,
): StackMergeBlocker | null {
  const overlays = usePROverlays();
  const listQueries = useQueries({
    queries: LIST_TABS.map((tabID) => ({
      queryKey: prListQueryKey(tabID),
      queryFn: () => Promise.resolve(undefined),
      enabled: false,
      staleTime: Infinity,
    })),
  });
  function compute(): StackMergeBlocker | null {
    if (!pr || pr.state !== "open") return null;
    if (updated) return { kind: "updated" };

    const rowsByKey = new Map<string, PR>();
    for (const query of listQueries) {
      const data = applyOverlays(
        query.data as DisplayedPRList | undefined,
        overlays,
      );
      for (const row of data?.prs ?? []) rowsByKey.set(prKey(row), row);
    }
    const key = prKey(pr);
    // The opened PR may come from linked navigation outside every loaded deck,
    // so include it to resolve its children and parents.
    rowsByKey.set(key, pr);
    const rows = [...rowsByKey.values()];
    const targets = linkedTargets(rows);

    for (const [childKey, parents] of targets) {
      if (!parents.some((parent) => prKey(parent) === key)) continue;
      const child = rowsByKey.get(childKey);
      if (
        child &&
        (child.state === "open" ||
          child.state === "merging" ||
          child.state === "closing")
      ) {
        return { kind: "child-open", number: child.number, repo: child.repo };
      }
    }

    const parents = new Map<
      string,
      { number: number; repo: string; state: string }
    >();
    for (const parent of targets.get(key) ?? []) {
      parents.set(prKey(parent), {
        number: parent.number,
        repo: parent.repo,
        state: parent.state,
      });
    }
    // Detail links carry parents even when no loaded list has the parent row.
    for (const linked of pr.linkedPRs ?? []) {
      const parentKey = prKey(linked);
      if (parents.has(parentKey)) continue;
      const row = rowsByKey.get(parentKey);
      parents.set(parentKey, {
        number: linked.number,
        repo: linked.repo,
        state: row?.state ?? getPROverlaysState(overlays, parentKey) ?? "open",
      });
    }
    for (const parent of parents.values()) {
      if (parent.state === "merging" || parent.state === "closing") {
        return {
          kind: "parent-merging",
          number: parent.number,
          repo: parent.repo,
        };
      }
    }
    return null;
  }

  const raw = compute();
  const kind = raw?.kind ?? null;
  const number = raw && raw.kind !== "updated" ? raw.number : 0;
  const repo = raw && raw.kind !== "updated" ? raw.repo : "";
  return useMemo<StackMergeBlocker | null>(() => {
    if (kind === null) return null;
    if (kind === "updated") return { kind: "updated" };
    return { kind, number, repo };
  }, [kind, number, repo]);
}

function getPROverlaysState(
  overlays: ReturnType<typeof usePROverlays>,
  key: string,
): string | undefined {
  const state = overlays[key]?.patch.state;
  return typeof state === "string" ? state : undefined;
}

export function stackBlockerMessage(
  blocker: StackMergeBlocker | null | undefined,
): string | null {
  if (!blocker) return null;
  if (blocker.kind === "updated") {
    return "Merge blocked until this pull request is refreshed.";
  }
  const label = `#${blocker.number}`;
  if (blocker.kind === "child-open") {
    return `Merge blocked until ${label} merges into this branch.`;
  }
  return `Merge blocked while ${label} is merging.`;
}
