import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { PR } from "../../lib/types";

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

export function hasPRChanges(before: PR, after: PR): boolean {
  return CHANGED_FIELDS.some((field) => before[field] !== after[field]);
}

/**
 * Drop the held snapshot and cache for a PR the user has left, so the next
 * visit reads the current answer.
 */
export function forgetUpdatedPR(queryClient: QueryClient, key: string): void {
  if (!getPRUpdates(queryClient)[key]) return;
  clearPRUpdated(queryClient, key);
  const separator = key.lastIndexOf("#");
  if (separator < 0) return;
  const repo = key.slice(0, separator);
  const number = Number(key.slice(separator + 1));
  if (!Number.isFinite(number)) return;
  queryClient.removeQueries({ queryKey: ["pr", repo, number] });
  queryClient.removeQueries({ queryKey: ["pr-diff", repo, number] });
}
