import type { QueryClient } from "@tanstack/react-query";
import { getPRs } from "../../lib/api";
import type { PRListResponse, PRTabID } from "../../lib/types";
import { buildDeck, prKey, withOwnerSummaries } from "./deck";
import { applyOverlays, getPROverlays, type PROverlays } from "./prOverlays";

export function prListQueryKey(tabID: PRTabID) {
  return ["prs", null, tabID] as const;
}

export function pendingListQueryKey(tabID: PRTabID) {
  return ["prs-pending", null, tabID] as const;
}

type DeckPosition = { key: string; bucket: string };

function deckPositions(
  response: PRListResponse,
  tabID: PRTabID,
  overlays: PROverlays,
): DeckPosition[] {
  const applied = applyOverlays(response, overlays) ?? response;
  const deck = buildDeck(
    withOwnerSummaries(applied.prs, applied.ownerSummaries),
    tabID,
    applied.viewer.login,
  );
  return deck.buckets.flatMap((bucket) =>
    bucket.items.map(({ pr }) => ({ key: prKey(pr), bucket: bucket.id })),
  );
}

function orderSignature(
  response: PRListResponse,
  tabID: PRTabID,
  overlays: PROverlays,
): string[] {
  return deckPositions(response, tabID, overlays).map(
    ({ key, bucket }) => `${bucket}\u0000${key}`,
  );
}

function sameOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** How many PRs a pending answer adds, removes, moves or rebuckets. */
export function prListChangeCount(
  displayed: PRListResponse,
  next: PRListResponse,
  tabID: PRTabID,
  overlays: PROverlays = {},
): number {
  const before = new Map<string, string>();
  for (const position of deckPositions(displayed, tabID, overlays)) {
    before.set(position.key, `${position.bucket}:${before.size}`);
  }
  const after = new Map<string, string>();
  for (const position of deckPositions(next, tabID, overlays)) {
    after.set(position.key, `${position.bucket}:${after.size}`);
  }
  const keys = new Set([...before.keys(), ...after.keys()]);
  let changed = 0;
  for (const key of keys) {
    if (before.get(key) !== after.get(key)) changed += 1;
  }
  return changed;
}

let readCounter = 0;
const latestSeqByTab = new Map<PRTabID, number>();
const latestReplaceSeqByTab = new Map<PRTabID, number>();

/** Stamp a read before its request so a slower older answer cannot win. */
export function beginPRListRead(): number {
  readCounter += 1;
  return readCounter;
}

export type PRListReceiveMode = "replace" | "background";
export type PRListReceiveResult = "applied" | "held" | "stale";

/**
 * Route one fetched list answer into the displayed snapshot or the pending
 * one. Only "replace" may change the order without the user accepting it.
 */
export function receivePRList(
  queryClient: QueryClient,
  tabID: PRTabID,
  response: PRListResponse,
  mode: PRListReceiveMode,
  seq?: number,
): PRListReceiveResult {
  if (seq !== undefined) {
    const latest = latestSeqByTab.get(tabID);
    const latestReplace = latestReplaceSeqByTab.get(tabID);
    // An explicit manual replacement supersedes later background reads, so a
    // poll that answered first cannot discard the answer the user asked for.
    // Replaces still keep their own order: an older replace cannot overwrite
    // a newer replace that already applied. latestReplace never exceeds
    // latest, so background reads only compare against latest.
    if (mode === "replace") {
      if (latestReplace !== undefined && seq < latestReplace) return "stale";
    } else if (latest !== undefined && seq < latest) {
      return "stale";
    }
    if (latest === undefined || seq > latest) latestSeqByTab.set(tabID, seq);
    if (
      mode === "replace" &&
      (latestReplace === undefined || seq > latestReplace)
    ) {
      latestReplaceSeqByTab.set(tabID, seq);
    }
  }

  const displayed = queryClient.getQueryData<PRListResponse>(
    prListQueryKey(tabID),
  );
  if (mode === "replace" || !displayed) {
    queryClient.setQueryData(prListQueryKey(tabID), response);
    queryClient.setQueryData(pendingListQueryKey(tabID), null);
    return "applied";
  }

  // A delayed open-only response must not undo a confirmed merge or close.
  const completed = new Set(
    displayed.prs
      .filter((pr) => pr.state === "merged" || pr.state === "closed")
      .map(prKey),
  );
  if (completed.size)
    response = {
      ...response,
      prs: response.prs.filter((pr) => !completed.has(prKey(pr))),
    };
  const overlays = getPROverlays(queryClient);
  const before = orderSignature(displayed, tabID, overlays);
  const after = orderSignature(response, tabID, overlays);
  if (sameOrder(before, after)) {
    queryClient.setQueryData(prListQueryKey(tabID), response);
    queryClient.setQueryData(pendingListQueryKey(tabID), null);
    return "applied";
  }

  queryClient.setQueryData(pendingListQueryKey(tabID), response);
  return "held";
}

/** Apply the snapshot the user just accepted, with no network request. */
export function acceptPendingPRList(
  queryClient: QueryClient,
  tabID: PRTabID,
): boolean {
  const pending = queryClient.getQueryData<PRListResponse>(
    pendingListQueryKey(tabID),
  );
  if (!pending) return false;
  queryClient.setQueryData(prListQueryKey(tabID), pending);
  queryClient.setQueryData(pendingListQueryKey(tabID), null);
  return true;
}

/**
 * Read every active list above the server TTLs. Used after actions that can
 * change list rows; the answer still goes through the same order check.
 */
export async function refreshPRLists(
  queryClient: QueryClient,
  options: { replace?: boolean } = {},
): Promise<void> {
  const active = queryClient.getQueryCache().findAll({
    queryKey: ["prs", null],
    predicate: (query) =>
      query.isActive() &&
      Array.isArray(query.queryKey) &&
      query.queryKey.length === 3 &&
      typeof query.queryKey[2] === "string",
  });
  await Promise.all(
    active.map(async (query) => {
      const tabID = query.queryKey[2] as PRTabID;
      const seq = beginPRListRead();
      try {
        const response = await getPRs({
          tab: tabID,
          repo: null,
          refresh: true,
        });
        receivePRList(
          queryClient,
          tabID,
          response,
          options.replace ? "replace" : "background",
          seq,
        );
      } catch {
        // A background reconciliation never interrupts the list with an error.
      }
    }),
  );
}
