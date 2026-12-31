import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { PR, PRListResponse, PRTabID } from "../../lib/types";

export type SettledPR = { tabID: PRTabID | ""; pr: PR };

const SETTLED_KEY = ["pr-settled"] as const;
const REFRESHING_KEY = ["pr-refreshing"] as const;
const NO_KEYS = new Set<string>();

function keyOf(pr: Pick<PR, "repo" | "number">): string {
  return `${pr.repo}#${pr.number}`;
}

export function getSettledPR(queryClient: QueryClient): SettledPR | null {
  return queryClient.getQueryData<SettledPR | null>(SETTLED_KEY) ?? null;
}

export function useSettledPR(tabID: PRTabID): SettledPR | null {
  const query = useQuery<SettledPR | null>({
    queryKey: SETTLED_KEY,
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
  });
  const settled = query.data;
  if (!settled) return null;
  if (settled.tabID !== "" && settled.tabID !== tabID) return null;
  return settled;
}

/**
 * Keep a completed PR pinned above the list and drop it from every cached open
 * list, so a fresh list response that no longer contains it compares cleanly.
 */
export function pinSettledPR(
  queryClient: QueryClient,
  tabID: PRTabID | "",
  pr: PR,
): void {
  queryClient.setQueryData<SettledPR>(SETTLED_KEY, { tabID, pr });
  const key = keyOf(pr);
  for (const prefix of ["prs", "prs-pending"] as const) {
    queryClient.setQueriesData<PRListResponse | null>(
      { queryKey: [prefix] },
      (response) => {
        if (!response) return response;
        const prs = response.prs.filter((item) => keyOf(item) !== key);
        return prs.length === response.prs.length
          ? response
          : { ...response, prs };
      },
    );
  }
}

export function clearSettledPR(queryClient: QueryClient): void {
  queryClient.setQueryData<SettledPR | null>(SETTLED_KEY, null);
}

export function useRefreshingKeys(): Set<string> {
  const query = useQuery<Set<string>>({
    queryKey: REFRESHING_KEY,
    queryFn: () => NO_KEYS,
    enabled: false,
    staleTime: Infinity,
  });
  return query.data ?? NO_KEYS;
}

export function getRefreshingKeys(queryClient: QueryClient): Set<string> {
  return queryClient.getQueryData<Set<string>>(REFRESHING_KEY) ?? NO_KEYS;
}

export function setRefreshingKeys(
  queryClient: QueryClient,
  keys: Set<string>,
): void {
  queryClient.setQueryData<Set<string>>(REFRESHING_KEY, keys);
}
