import type { QueryClient } from "@tanstack/react-query";
import { getPRs } from "../../lib/api";
import type { PR, PRListResponse, PRTabID } from "../../lib/types";
import { buildDeck, prKey, withOwnerSummaries } from "./deck";
import { applyOverlays, getPROverlays, type PROverlays } from "./prOverlays";
import { setRefreshingKeys } from "./prSettled";

export const prListQueryPrefix = ["prs", null] as const;

export function prListQueryKey(tabID: PRTabID) {
  return [...prListQueryPrefix, tabID] as const;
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

/**
 * How many PRs a pending answer adds, removes, reorders or rebuckets. Index
 * shifts caused by a row entering or leaving do not count on their own.
 */
export function prListChangeCount(
  displayed: PRListResponse,
  next: PRListResponse,
  tabID: PRTabID,
  overlays: PROverlays = {},
): number {
  const before = deckPositions(displayed, tabID, overlays);
  const after = deckPositions(next, tabID, overlays);
  const beforeBuckets = new Map(before.map(({ key, bucket }) => [key, bucket]));
  const afterBuckets = new Map(after.map(({ key, bucket }) => [key, bucket]));
  const changed = new Set<string>();
  for (const key of new Set([
    ...beforeBuckets.keys(),
    ...afterBuckets.keys(),
  ])) {
    if (beforeBuckets.get(key) !== afterBuckets.get(key)) changed.add(key);
  }
  const commonBefore = before
    .filter(({ key }) => afterBuckets.has(key))
    .map(({ key }) => key);
  const commonAfter = after
    .filter(({ key }) => beforeBuckets.has(key))
    .map(({ key }) => key);
  const beforeIndex = new Map(commonBefore.map((key, index) => [key, index]));
  commonAfter.forEach((key, index) => {
    if (beforeIndex.get(key) !== index) changed.add(key);
  });
  return changed.size;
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

function activeListTabs(queryClient: QueryClient): PRTabID[] {
  return queryClient
    .getQueryCache()
    .findAll({
      queryKey: prListQueryPrefix,
      predicate: (query) =>
        query.isActive() &&
        Array.isArray(query.queryKey) &&
        query.queryKey.length === 3 &&
        typeof query.queryKey[2] === "string",
    })
    .map((query) => query.queryKey[2] as PRTabID);
}

/**
 * Read every active list above the server TTLs. Used after actions that can
 * change list rows; the answer still goes through the same order check.
 */
export async function refreshPRLists(
  queryClient: QueryClient,
  options: { replace?: boolean } = {},
): Promise<void> {
  await Promise.all(
    activeListTabs(queryClient).map(async (tabID) => {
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

function stackComponent(merged: PR, prs: PR[]): Set<string> {
  const members = new Map<string, PR>([[prKey(merged), merged]]);
  for (const pr of prs) members.set(prKey(pr), pr);
  const component = new Set([prKey(merged)]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const candidate of members.values()) {
      const key = prKey(candidate);
      if (component.has(key)) continue;
      for (const memberKey of component) {
        const member = members.get(memberKey);
        if (!member) continue;
        if (candidate.repo.toLowerCase() !== member.repo.toLowerCase())
          continue;
        if (
          (candidate.baseBranch && candidate.baseBranch === member.branch) ||
          (member.baseBranch && member.baseBranch === candidate.branch)
        ) {
          component.add(key);
          grew = true;
          break;
        }
      }
    }
  }
  return component;
}

function applyAffectedRows(
  queryClient: QueryClient,
  tabID: PRTabID,
  response: PRListResponse,
  keys: Set<string>,
): void {
  const fresh = new Map(response.prs.map((pr) => [prKey(pr), pr]));
  for (const [queryKey, pending] of [
    [prListQueryKey(tabID), false],
    [pendingListQueryKey(tabID), true],
  ] as const) {
    queryClient.setQueryData<PRListResponse | null>(queryKey, (current) => {
      if (!current) return current;
      let touched = false;
      const prs = current.prs.flatMap((pr) => {
        const key = prKey(pr);
        if (!keys.has(key)) return [pr];
        touched = true;
        const next = fresh.get(key);
        return next && !(pending && next.state !== "open") ? [next] : [];
      });
      return touched ? { ...current, prs } : current;
    });
  }
}

/**
 * Refresh the rows a merge can affect. Merging into the default branch moves
 * every PR's target, so the whole list is replaced. Merging into a stacked
 * branch only touches PRs sharing that branch, so those rows show a skeleton
 * and the rest of the fresh answer goes through the normal pending check.
 */
export async function refreshAfterMerge(
  queryClient: QueryClient,
  merged: PR,
): Promise<void> {
  const crossBranch =
    merged.defaultBranch !== "" &&
    merged.baseBranch !== "" &&
    merged.baseBranch !== merged.defaultBranch;
  if (!crossBranch) {
    await refreshPRLists(queryClient, { replace: true });
    return;
  }
  const tabs = activeListTabs(queryClient);
  if (!tabs.length) return;
  const known: PR[] = [merged];
  const seen = new Set<string>([prKey(merged)]);
  for (const tabID of tabs) {
    const responses = [
      queryClient.getQueryData<PRListResponse>(prListQueryKey(tabID)),
      queryClient.getQueryData<PRListResponse>(pendingListQueryKey(tabID)),
    ];
    for (const response of responses) {
      for (const pr of response?.prs ?? []) {
        const key = prKey(pr);
        if (seen.has(key)) continue;
        seen.add(key);
        known.push(pr);
      }
    }
  }
  const affected = stackComponent(merged, known);
  affected.delete(prKey(merged));
  if (!affected.size) return;
  setRefreshingKeys(queryClient, affected);
  try {
    await Promise.all(
      tabs.map(async (tabID) => {
        const seq = beginPRListRead();
        try {
          const response = await getPRs({
            tab: tabID,
            repo: null,
            refresh: true,
          });
          applyAffectedRows(queryClient, tabID, response, affected);
          receivePRList(queryClient, tabID, response, "background", seq);
        } catch {
          // The old stack rows stay when the refresh cannot reach GitHub.
        }
      }),
    );
  } finally {
    setRefreshingKeys(queryClient, new Set());
  }
}
