import type { QueryClient } from "@tanstack/react-query";
import { getPRs } from "../../lib/api";
import type { PRListResponse, PRTabID } from "../../lib/types";
import { buildDeck, prKey, withOwnerSummaries } from "./deck";
import { linkedTargets, linearStacks, listEntries } from "./linked/prLinks";
import { readLinkedPRsFlag } from "./linked/linkedPRsFlag";

export const prListQueryPrefix = ["prs", null] as const;

export function prListQueryKey(tabID: PRTabID) {
  return [...prListQueryPrefix, tabID] as const;
}

export function pendingListQueryKey(tabID: PRTabID) {
  return ["prs-pending", null, tabID] as const;
}

// Keep the accepted inputs to deck layout alongside the live row data.
export type DisplayedPRList = PRListResponse & {
  layout?: PRListResponse;
};

function deckLayout(response: PRListResponse, tabID: PRTabID, linked: boolean) {
  const deck = buildDeck(
    withOwnerSummaries(response.prs, response.ownerSummaries),
    tabID,
    response.viewer.login,
  );
  const ordered = deck.buckets.flatMap((bucket) =>
    bucket.items.map(({ pr }) => pr),
  );
  const order = ordered.map(prKey);
  const positions = new Map(
    deck.buckets.flatMap((bucket) =>
      bucket.items.map(({ pr }): [string, string[]] => [
        prKey(pr),
        [bucket.id],
      ]),
    ),
  );
  if (!linked) return { order, positions, stackOrder: order };

  const targets = linkedTargets(ordered);
  const stacks = response.incompleteRepos?.length
    ? []
    : linearStacks(ordered, targets);
  const entries = listEntries(ordered, stacks);
  for (const { members } of entries) {
    const base = prKey(members[members.length - 1]);
    for (const pr of members) {
      const key = prKey(pr);
      const position = positions.get(key);
      const branch = pr.baseBranch === pr.defaultBranch ? "" : pr.baseBranch;
      position?.push(base, branch, ...(targets.get(key) ?? []).map(prKey));
    }
  }
  return {
    order,
    positions,
    stackOrder: entries.flatMap(({ members }) => members.map(prKey)),
  };
}

/**
 * How many PRs a pending answer adds, removes, reorders or rebuckets. Index
 * shifts caused by a row entering or leaving do not count on their own.
 */
export function prListChangeCount(
  displayed: PRListResponse,
  next: PRListResponse,
  tabID: PRTabID,
  linked = readLinkedPRsFlag(),
): number {
  const before = deckLayout(displayed, tabID, linked);
  const after = deckLayout(next, tabID, linked);
  const changed = new Set<string>();
  for (const [key, position] of before.positions) {
    const candidate = after.positions.get(key);
    if (
      !candidate ||
      candidate.length !== position.length ||
      position.some((value, index) => value !== candidate[index])
    ) {
      changed.add(key);
    }
  }
  for (const key of after.positions.keys()) {
    if (!before.positions.has(key)) changed.add(key);
  }

  function compareOrder(oldOrder: string[], newOrder: string[]) {
    const commonBefore = oldOrder.filter((key) => after.positions.has(key));
    const commonAfter = newOrder.filter((key) => before.positions.has(key));
    commonAfter.forEach((key, index) => {
      if (commonBefore[index] !== key) changed.add(key);
    });
  }
  compareOrder(before.order, after.order);
  if (linked) compareOrder(before.stackOrder, after.stackOrder);
  return changed.size;
}

function hasLayoutChanges(
  displayed: PRListResponse,
  next: PRListResponse,
  tabID: PRTabID,
): boolean {
  const linked = readLinkedPRsFlag();
  if (prListChangeCount(displayed, next, tabID, linked)) return true;
  if (!linked) return false;

  // A cross-repository stack or an incomplete repository can change which
  // stacks appear when the user narrows the deck to a single repository.
  const scope = (response: PRListResponse, repo: string) => ({
    ...response,
    prs: response.prs.filter((pr) => pr.repo.toLowerCase() === repo),
    incompleteRepos: response.incompleteRepos?.filter(
      (item) => item.repo.toLowerCase() === repo,
    ),
  });
  const repos = new Set(displayed.prs.map((pr) => pr.repo.toLowerCase()));
  if (repos.size < 2) return false;
  return [...repos].some((repo) =>
    prListChangeCount(scope(displayed, repo), scope(next, repo), tabID, linked),
  );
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

  const displayed = queryClient.getQueryData<DisplayedPRList>(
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
  const layout = displayed.layout ?? displayed;
  const changed = hasLayoutChanges(layout, response, tabID);
  const fresh = new Map(response.prs.map((pr) => [prKey(pr), pr]));
  queryClient.setQueryData<DisplayedPRList>(prListQueryKey(tabID), {
    ...response,
    layout,
    prs: changed
      ? displayed.prs.map((pr) => fresh.get(prKey(pr)) ?? pr)
      : response.prs,
  });
  queryClient.setQueryData(
    pendingListQueryKey(tabID),
    changed ? response : null,
  );
  return changed ? "held" : "applied";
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
export async function refreshPRLists(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    activeListTabs(queryClient).map(async (tabID) => {
      const seq = beginPRListRead();
      try {
        const response = await getPRs({
          tab: tabID,
          repo: null,
          refresh: true,
        });
        receivePRList(queryClient, tabID, response, "background", seq);
      } catch {
        // A background reconciliation never interrupts the list with an error.
      }
    }),
  );
}
