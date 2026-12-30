import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { PR, PRDetailResponse, PRListResponse } from "../../lib/types";

type PRPatch = Partial<PR>;

export type PROverlay =
  | { kind: "patch"; patch: PRPatch; token: number }
  | { kind: "removed"; patch: PRPatch; token: number };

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

function put(
  queryClient: QueryClient,
  key: string,
  overlay: PROverlay,
): number {
  nextToken += 1;
  const token = nextToken;
  const stored = { ...overlay, token };
  setPROverlays(queryClient, {
    ...getPROverlays(queryClient),
    [key]: stored,
  });
  return token;
}

/** Show a local field change on one PR until its mutation settles. */
export function applyPRPatch(
  queryClient: QueryClient,
  key: string,
  patch: PRPatch,
): number {
  return put(queryClient, key, { kind: "patch", patch, token: 0 });
}

/**
 * Hide one PR from every list while its detail shows the terminal state until
 * the merge or close settles.
 */
export function applyPRRemoval(
  queryClient: QueryClient,
  key: string,
  detailPatch: PRPatch,
): number {
  return put(queryClient, key, {
    kind: "removed",
    patch: detailPatch,
    token: 0,
  });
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
  const prs = response.prs.flatMap((pr) => {
    const overlay = overlayForPR(overlays, pr);
    if (!overlay) return [pr];
    changed = true;
    if (overlay.kind === "removed") return [];
    return [{ ...pr, ...overlay.patch }];
  });
  return changed ? { ...response, prs } : response;
}

function patchListResponse(
  response: PRListResponse | undefined,
  key: string,
  overlay: PROverlay,
): PRListResponse | undefined {
  if (!response) return response;
  let changed = false;
  const prs = response.prs.flatMap((pr) => {
    if (overlayKey(pr.repo, pr.number) !== key) return [pr];
    changed = true;
    if (overlay.kind === "removed") return [];
    return [{ ...pr, ...overlay.patch }];
  });
  return changed ? { ...response, prs } : response;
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
  for (const prefix of ["prs", "prs-pending"] as const) {
    queryClient.setQueriesData<PRListResponse>(
      { queryKey: [prefix] },
      (response) => patchListResponse(response, key, overlay),
    );
  }
  queryClient.setQueriesData<PRDetailResponse>(
    { queryKey: ["pr"] },
    (response) => patchDetailResponse(response, key, overlay.patch),
  );
  clearPROverlay(queryClient, key, token);
}
