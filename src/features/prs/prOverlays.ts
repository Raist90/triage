import type { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import type { PR, PRDetailResponse, PRListResponse } from "../../lib/types";

type PRPatch = Partial<PR>;

export type PROverlay =
  | { kind: "patch"; patch: PRPatch; token: number }
  | { kind: "removed"; patch: PRPatch; token: number };

type PROverlayState = {
  overlays: Record<string, PROverlay>;
};

/**
 * Local PR state for an action that is still settling on GitHub. The list and
 * detail derive from this overlay; dropping it rolls the screen back to the
 * last authoritative response.
 */
export const usePROverlayStore = create<PROverlayState>(() => ({
  overlays: {},
}));

let nextToken = 0;

function overlayKey(repo: string, number: number): string {
  return `${repo}#${number}`;
}

function put(key: string, overlay: PROverlay): number {
  nextToken += 1;
  const token = nextToken;
  const stored = { ...overlay, token };
  usePROverlayStore.setState((state) => ({
    overlays: { ...state.overlays, [key]: stored },
  }));
  return token;
}

/** Show a local field change on one PR until its mutation settles. */
export function applyPRPatch(key: string, patch: PRPatch): number {
  return put(key, { kind: "patch", patch, token: 0 });
}

/**
 * Hide one PR from every list while its detail shows the terminal state until
 * the merge or close settles.
 */
export function applyPRRemoval(key: string, detailPatch: PRPatch): number {
  return put(key, { kind: "removed", patch: detailPatch, token: 0 });
}

function overlayForPR(
  overlays: Record<string, PROverlay>,
  pr: Pick<PR, "repo" | "number">,
): PROverlay | undefined {
  return overlays[overlayKey(pr.repo, pr.number)];
}

/** Drop an overlay only while it is still the action that installed it. */
export function clearPROverlay(key: string, token: number): void {
  const current = usePROverlayStore.getState().overlays[key];
  if (!current || current.token !== token) return;
  usePROverlayStore.setState((state) => {
    const next = { ...state.overlays };
    delete next[key];
    return { overlays: next };
  });
}

export function applyOverlayToPR(pr: PR, overlay?: PROverlay): PR | undefined {
  if (!overlay) return pr;
  return { ...pr, ...overlay.patch };
}

export function applyOverlays(
  response: PRListResponse | undefined,
  overlays: Record<string, PROverlay>,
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
  const overlay = usePROverlayStore.getState().overlays[key];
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
  clearPROverlay(key, token);
}
