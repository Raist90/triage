import type { QueryClient } from "@tanstack/react-query";
import { getPRs } from "../../lib/api";
import type { PR, PRListResponse, PRTabID } from "../../lib/types";
import { buildDeck, prKey, withOwnerSummaries } from "./deck";
import { deckPaths } from "./linked/prLinks";
import { readLinkedPRsFlag } from "./linked/linkedPRsFlag";
import { hasPRChanges, markPRUpdated } from "./prUpdates";
import { markStackParentsUpdated } from "./prOverlays";
import { useUIStore } from "../../stores/ui";

export const prListQueryPrefix = ["prs", null] as const;

export function prListQueryKey(tabID: PRTabID) {
  return [...prListQueryPrefix, tabID] as const;
}

export function pendingListQueryKey(tabID: PRTabID) {
  return ["prs-pending", null, tabID] as const;
}

// The accepted deck's layout inputs, kept alongside the live row data while a
// staged list waits for Update list. See docs/GLOSSARY.md for the terms.
export type DisplayedPRList = PRListResponse & {
  layout?: PRListResponse;
};

/** Narrow a list answer to one repository, or keep it whole for `null`. */
function scopePRList(
  response: PRListResponse,
  repo: string | null,
): PRListResponse {
  if (!repo) return response;
  const target = repo.toLowerCase();
  return {
    ...response,
    prs: response.prs.filter((pr) => pr.repo.toLowerCase() === target),
    incompleteRepos: response.incompleteRepos?.filter(
      (item) => item.repo.toLowerCase() === target,
    ),
  };
}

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

  const { targets, entries } = deckPaths(
    ordered,
    ordered,
    Boolean(response.incompleteRepos?.length),
  );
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
  linked: boolean,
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
  // A linked deck shows stacks, so only its rendered stack order counts;
  // raw order moves inside a stack do not change any row position.
  compareOrder(
    linked ? before.stackOrder : before.order,
    linked ? after.stackOrder : after.order,
  );
  return changed.size;
}

/**
 * How many PRs an Update list banner reports for a held snapshot: the count
 * in the combined deck, or the largest per-repository count when only a
 * narrowed scope changed.
 */
export function prListLayoutChangeCount(
  displayed: PRListResponse,
  next: PRListResponse,
  tabID: PRTabID,
  linked: boolean,
): number {
  const whole = prListChangeCount(displayed, next, tabID, linked);
  if (whole || !linked) return whole;

  // A cross-repository stack or an incomplete repository can change which
  // stacks appear when the user narrows the deck to a single repository.
  const repos = new Set(displayed.prs.map((pr) => pr.repo.toLowerCase()));
  if (repos.size < 2) return 0;
  let max = 0;
  for (const repo of repos) {
    const count = prListChangeCount(
      scopePRList(displayed, repo),
      scopePRList(next, repo),
      tabID,
      linked,
    );
    if (count > max) max = count;
  }
  return max;
}

/**
 * The Update list count for a held pending answer in the current scope: the
 * narrowed repository's change count, or the combined deck's layout count.
 */
export function prListPendingChangeCount(
  displayed: PRListResponse,
  pending: PRListResponse,
  tabID: PRTabID,
  scopedRepo: string | null,
  linked: boolean,
): number {
  if (scopedRepo)
    return prListChangeCount(
      scopePRList(displayed, scopedRepo),
      scopePRList(pending, scopedRepo),
      tabID,
      linked,
    );
  return prListLayoutChangeCount(displayed, pending, tabID, linked);
}

let readCounter = 0;
const latestSeqByTab = new Map<PRTabID, number>();
const latestReplaceSeqByTab = new Map<PRTabID, number>();

/** Stamp a read before its request so a slower older answer cannot win. */
export function beginPRListRead(): number {
  readCounter += 1;
  return readCounter;
}

/** A child that landed remotely makes its open parents stale, even when no
 * local overlay settled. */
function markMergedChildTransitions(
  queryClient: QueryClient,
  before: PR[],
  after: PR[],
): void {
  if (before.length === 0) return;
  const previousStates = new Map(before.map((pr) => [prKey(pr), pr.state]));
  for (const pr of after) {
    if (pr.state !== "merged") continue;
    const key = prKey(pr);
    const previous = previousStates.get(key);
    if (previous !== undefined && previous !== "merged") {
      markStackParentsUpdated(queryClient, key);
    }
  }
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
    if (displayed) {
      markMergedChildTransitions(queryClient, displayed.prs, response.prs);
    }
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
  markMergedChildTransitions(queryClient, displayed.prs, response.prs);
  const selected = useUIStore.getState().selectedPR;
  const displayedSelected = selected
    ? displayed.prs.find((pr) => prKey(pr) === selected)
    : undefined;
  const freshSelected = selected
    ? response.prs.find((pr) => prKey(pr) === selected)
    : undefined;
  const heldSelected =
    selected &&
    displayedSelected &&
    freshSelected &&
    displayedSelected.state === "open" &&
    freshSelected.state === "open" &&
    hasPRChanges(displayedSelected, freshSelected)
      ? displayedSelected
      : undefined;
  if (heldSelected) markPRUpdated(queryClient, prKey(heldSelected));

  const layout = displayed.layout ?? displayed;
  const changed =
    prListLayoutChangeCount(layout, response, tabID, readLinkedPRsFlag()) > 0;
  if (!changed) {
    // The selected row keeps the snapshot its detail shows; every other row
    // and top-level field takes the fresh answer.
    const next = heldSelected
      ? {
          ...response,
          prs: response.prs.map((pr) =>
            prKey(pr) === prKey(heldSelected) ? heldSelected : pr,
          ),
        }
      : response;
    queryClient.setQueryData(prListQueryKey(tabID), next);
    queryClient.setQueryData(pendingListQueryKey(tabID), null);
    return "applied";
  }
  const fresh = new Map(response.prs.map((pr) => [prKey(pr), pr]));
  queryClient.setQueryData<DisplayedPRList>(prListQueryKey(tabID), {
    ...response,
    layout,
    prs: displayed.prs.map((pr) =>
      heldSelected && prKey(pr) === prKey(heldSelected)
        ? heldSelected
        : (fresh.get(prKey(pr)) ?? pr),
    ),
  });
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
