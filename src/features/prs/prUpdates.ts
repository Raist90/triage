import { useQuery, type QueryClient } from "@tanstack/react-query";
import type {
  PR,
  PRDetailResponse,
  PRListResponse,
  PRTabID,
} from "../../lib/types";
import { prKey } from "./deck";
import { pendingListQueryKey } from "./prListState";

/** PRs whose polled detail moved past the snapshot the reader opened. */
type PRUpdates = Record<string, true>;

const PR_UPDATES_KEY = ["pr-updated"] as const;
const PR_ACCEPTED_KEY = ["pr-accepted"] as const;

const EMPTY_UPDATES: PRUpdates = {};

function getPRUpdates(queryClient: QueryClient): PRUpdates {
  return queryClient.getQueryData<PRUpdates>(PR_UPDATES_KEY) ?? EMPTY_UPDATES;
}

export function usePRUpdates(): PRUpdates {
  const query = useQuery<PRUpdates>({
    queryKey: PR_UPDATES_KEY,
    queryFn: () => EMPTY_UPDATES,
    enabled: false,
    staleTime: Infinity,
  });
  return query.data ?? EMPTY_UPDATES;
}

export function markPRUpdated(queryClient: QueryClient, key: string): void {
  const current = getPRUpdates(queryClient);
  if (current[key]) return;
  queryClient.setQueryData<PRUpdates>(PR_UPDATES_KEY, {
    ...current,
    [key]: true,
  });
}

export function clearPRUpdated(queryClient: QueryClient, key: string): void {
  const current = getPRUpdates(queryClient);
  if (!current[key]) return;
  const next = { ...current };
  delete next[key];
  queryClient.setQueryData(PR_UPDATES_KEY, next);
}

/** Tell an open detail to adopt the fresh answer it was holding back. */
export function markPRAccepted(queryClient: QueryClient, key: string): void {
  const current =
    queryClient.getQueryData<Record<string, number>>(PR_ACCEPTED_KEY) ?? {};
  queryClient.setQueryData<Record<string, number>>(PR_ACCEPTED_KEY, {
    ...current,
    [key]: (current[key] ?? 0) + 1,
  });
  clearPRUpdated(queryClient, key);
}

export function usePRAccepted(key: string): number {
  const query = useQuery<Record<string, number>>({
    queryKey: PR_ACCEPTED_KEY,
    queryFn: () => ({}),
    enabled: false,
    staleTime: Infinity,
  });
  return query.data?.[key] ?? 0;
}

/** Fingerprint fields whose change means the reader is looking at an older PR. */
const CHANGED_FIELDS = [
  "headSHA",
  "baseSHA",
  "baseBranch",
  "branch",
  "title",
  "description",
  "state",
  "isDraft",
  "updatedAt",
  "mergeable",
  "mergeStateStatus",
  "commitCount",
  "reviewState",
  "checkStatus",
  "author",
] as const satisfies readonly (keyof PR)[];

export function hasPRChanges(
  before: PR,
  after: PR,
  ignore: readonly (keyof PR)[] = [],
): boolean {
  return CHANGED_FIELDS.some(
    (field) => !ignore.includes(field) && before[field] !== after[field],
  );
}

type PRListWithLayout = PRListResponse & { layout?: PRListResponse };

function reconcileHeldRow(
  queryClient: QueryClient,
  key: string,
  cachedDetail: PR | undefined,
): void {
  const lists = queryClient.getQueriesData<PRListWithLayout>({
    queryKey: ["prs"],
  });
  for (const [queryKey, list] of lists) {
    if (!list || !Array.isArray(queryKey)) continue;
    const tabID = queryKey[2];
    if (typeof tabID !== "string") continue;
    const pending = queryClient.getQueryData<PRListResponse>(
      pendingListQueryKey(tabID as PRTabID),
    );
    const pendingRow = pending?.prs.find((pr) => prKey(pr) === key);
    const fresh = pendingRow ?? cachedDetail;
    if (!fresh) continue;
    const replaceRow = (response: PRListResponse): PRListResponse => {
      let changed = false;
      const prs = response.prs.map((row) => {
        if (prKey(row) !== key) return row;
        changed = true;
        return { ...row, ...fresh };
      });
      return changed ? { ...response, prs } : response;
    };
    const next = replaceRow(list);
    const layout = list.layout ? replaceRow(list.layout) : undefined;
    if (next === list && (!layout || layout === list.layout)) continue;
    queryClient.setQueryData<PRListWithLayout>(
      queryKey,
      layout ? { ...next, layout } : next,
    );
  }
}

/**
 * Drop the held snapshot and cache for a PR the user has left, and put the
 * fresh row back into the lists so it is not left showing the old snapshot.
 */
export function forgetUpdatedPR(queryClient: QueryClient, key: string): void {
  if (!getPRUpdates(queryClient)[key]) return;
  clearPRUpdated(queryClient, key);
  const separator = key.lastIndexOf("#");
  if (separator < 0) return;
  const repo = key.slice(0, separator);
  const number = Number(key.slice(separator + 1));
  if (!Number.isFinite(number)) return;
  const cachedDetail = queryClient.getQueryData<PRDetailResponse>([
    "pr",
    repo,
    number,
  ])?.pr;
  reconcileHeldRow(queryClient, key, cachedDetail);
  queryClient.removeQueries({ queryKey: ["pr", repo, number] });
  queryClient.removeQueries({ queryKey: ["pr-diff", repo, number] });
}
