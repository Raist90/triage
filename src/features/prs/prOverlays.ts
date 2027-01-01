import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { PR, PRDetailResponse, PRListResponse } from "../../lib/types";

import type { DisplayedPRList } from "./prListState";
import { linkedTargets } from "./linked/prLinks";
import { markPRUpdated } from "./prUpdates";

type PRPatch = Partial<PR>;

export type PROverlay = { patch: PRPatch; token: number };
export type PROverlays = Record<string, PROverlay>;

const EMPTY_OVERLAYS: PROverlays = {};

/** Ephemeral mutation intent lives beside the query cache, never in a store. */
const PR_OVERLAYS_KEY = ["pr-overlays"] as const;

export function getPROverlays(queryClient: QueryClient): PROverlays {
  return (
    queryClient.getQueryData<PROverlays>(PR_OVERLAYS_KEY) ?? EMPTY_OVERLAYS
  );
}

function setPROverlays(queryClient: QueryClient, overlays: PROverlays): void {
  queryClient.setQueryData(PR_OVERLAYS_KEY, overlays);
}

/**
 * Local PR state for an action that is still settling on GitHub. The list and
 * detail derive from this overlay; dropping it rolls the screen back to the
 * last authoritative response.
 */
export function usePROverlays(): PROverlays {
  const query = useQuery<PROverlays>({
    queryKey: PR_OVERLAYS_KEY,
    queryFn: () => EMPTY_OVERLAYS,
    enabled: false,
    staleTime: Infinity,
  });
  return query.data ?? EMPTY_OVERLAYS;
}

let nextToken = 0;

function overlayKey(repo: string, number: number): string {
  return `${repo}#${number}`;
}

export function applyPRPatch(
  queryClient: QueryClient,
  key: string,
  patch: PRPatch,
): number {
  const token = ++nextToken;
  setPROverlays(queryClient, {
    ...getPROverlays(queryClient),
    [key]: { patch, token },
  });
  return token;
}

function overlayForPR(
  overlays: PROverlays,
  pr: Pick<PR, "repo" | "number">,
): PROverlay | undefined {
  return overlays[overlayKey(pr.repo, pr.number)];
}

/** Drop an overlay only while it is still the action that installed it. */
export function clearPROverlay(
  queryClient: QueryClient,
  key: string,
  token: number,
): void {
  const overlays = getPROverlays(queryClient);
  const current = overlays[key];
  if (!current || current.token !== token) return;
  const next = { ...overlays };
  delete next[key];
  setPROverlays(queryClient, next);
}

export function applyOverlayToPR(pr: PR, overlay?: PROverlay): PR | undefined {
  if (!overlay) return pr;
  return { ...pr, ...overlay.patch };
}

export function applyOverlays(
  response: PRListResponse | undefined,
  overlays: PROverlays,
): PRListResponse | undefined {
  if (!response) return undefined;
  let changed = false;
  const prs = response.prs.map((pr) => {
    const overlay = overlayForPR(overlays, pr);
    if (!overlay) return pr;
    changed = true;
    return { ...pr, ...overlay.patch };
  });
  return changed ? { ...response, prs } : response;
}

// Only the displayed deck retains completed rows. A staged refresh must
// already exclude them, even if it arrived before the action finished.
export function updatePRLists(
  queryClient: QueryClient,
  key: string,
  patch: PRPatch,
) {
  const completed = patch.state === "merged" || patch.state === "closed";
  let childMerged = false;
  for (const prefix of ["prs", "prs-pending"] as const) {
    queryClient.setQueriesData<DisplayedPRList>(
      { queryKey: [prefix] },
      (response) => {
        if (!response) return response;
        const index = response.prs.findIndex(
          (pr) => overlayKey(pr.repo, pr.number) === key,
        );
        if (index < 0) return response;
        const prs = response.prs.slice();
        if (completed && prefix === "prs-pending") prs.splice(index, 1);
        else {
          if (
            completed &&
            prefix === "prs" &&
            patch.state === "merged" &&
            prs[index].state !== "merged"
          ) {
            childMerged = true;
          }
          if (completed && prs[index].state === patch.state) return response;
          prs[index] = { ...prs[index], ...patch };
        }
        return prefix === "prs"
          ? { ...response, prs, layout: response.layout ?? response }
          : { ...response, prs };
      },
    );
  }
  if (childMerged) markStackParentsUpdated(queryClient, key);
}

function patchDetailResponse(
  response: PRDetailResponse | undefined,
  key: string,
  patch: PRPatch,
): PRDetailResponse | undefined {
  if (!response) return response;
  if (overlayKey(response.pr.repo, response.pr.number) !== key) return response;
  return { ...response, pr: { ...response.pr, ...patch } };
}

/**
 * Fold a settled overlay into every cached list, pending snapshot and detail,
 * then drop it. The optimistic state has become the base, so clearing the
 * overlay never flips the row or detail back to the pre-action answer.
 */
export function settlePROverlay(
  queryClient: QueryClient,
  key: string,
  token: number,
): void {
  const overlay = getPROverlays(queryClient)[key];
  if (!overlay || overlay.token !== token) return;
  const patch =
    overlay.patch.state === "merging"
      ? { state: "merged" }
      : overlay.patch.state === "closing"
        ? { state: "closed" }
        : overlay.patch;
  updatePRLists(queryClient, key, patch);
  queryClient.setQueriesData<PRDetailResponse>(
    { queryKey: ["pr"] },
    (response) => patchDetailResponse(response, key, patch),
  );
  clearPROverlay(queryClient, key, token);
}

/**
 * A merged child changes the branch its parent targets, so the parent's open
 * snapshot is stale until the reader refreshes it.
 */
export function markStackParentsUpdated(
  queryClient: QueryClient,
  childKey: string,
) {
  const lists = queryClient.getQueriesData<DisplayedPRList>({
    queryKey: ["prs"],
  });
  for (const [, list] of lists) {
    if (!list) continue;
    const targets = linkedTargets(list.prs);
    for (const parent of targets.get(childKey) ?? []) {
      if (parent.state !== "open") continue;
      const parentKey = overlayKey(parent.repo, parent.number);
      const cached = queryClient.getQueryData([
        "pr",
        parent.repo,
        parent.number,
      ]);
      if (cached) markPRUpdated(queryClient, parentKey);
    }
  }
}
