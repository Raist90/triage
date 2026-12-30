import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorState } from "../../components/ErrorState";
import { Button } from "../../components/ui";
import { PRRepoList } from "./PRRepoList";
import { describeError, getPR, getPRs } from "../../lib/api";
import { useLiveRefresh } from "../../lib/liveRefresh";
import { refreshOpenPR, syncPRHead } from "../../lib/prRefresh";
import type { PR, PRListResponse, PRTabID, Repo } from "../../lib/types";
import { useUIStore } from "../../stores/ui";
import { PRFilterChips } from "./PRFilterChips";
import { PRListBody } from "./PRListBody";
import { PRListToolbar } from "./PRListToolbar";
import {
  filterChips,
  filterPRs,
  hasFacetFilters,
  type FilterChip,
} from "./prFilters";
import { buildDeck, prKey, withOwnerSummaries } from "./deck";
import { optionID } from "./deckPresentation";
import { linkedOrder } from "./linked/prLinks";
import { applyOverlays, updatePRLists, usePROverlays } from "./prOverlays";
import {
  clearSettledPR,
  getSettledPR,
  useRefreshingKeys,
  useSettledPR,
} from "./prSettled";
import {
  acceptPendingPRList,
  beginPRListRead,
  pendingListQueryKey,
  prListChangeCount,
  prListQueryKey,
  receivePRList,
} from "./prListState";

import { readLinkedPRsFlag } from "./linked/linkedPRsFlag";

const allLabels: Record<PRTabID, string> = {
  mine: "All my PRs",
  review: "All review requests",
  all: "All open PRs",
};

/** Lets the skeleton paint before accepting a pending snapshot. */
const SWAP_DELAY_MS = 120;

type RefreshFailure = {
  message: string;
  /** The list's dataUpdatedAt when the manual refresh failed. */
  listDataAt: number;
};

export function PRList({
  tabID,
  tabLabel,
  repos = [],
}: {
  tabID: PRTabID;
  tabLabel: string;
  repos?: Repo[];
}) {
  const [linkedPRs] = useState(readLinkedPRsFlag);
  const scope = useUIStore((state) => state.prScope);
  const openPRScope = useUIStore((state) => state.openPRScope);
  const root = scope.kind === "repos";
  const scopedRepo = scope.kind === "repo" ? scope.repo : null;
  const allLabel = allLabels[tabID] ?? tabLabel;
  const label = scopedRepo ?? (scope.kind === "all" ? allLabel : tabLabel);
  const queryClient = useQueryClient();
  const queryKey = prListQueryKey(tabID);
  const overlays = usePROverlays();
  const settled = useSettledPR(tabID);
  const refreshingKeys = useRefreshingKeys();
  const pinnedPR = settled?.pr ?? null;
  const pinnedKey = pinnedPR ? prKey(pinnedPR) : null;

  const query = useQuery({
    queryKey,
    queryFn: () => getPRs({ tab: tabID, repo: null, refresh: false }),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const pendingQuery = useQuery<PRListResponse | null>({
    queryKey: pendingListQueryKey(tabID),
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
  });
  const pending = pendingQuery.data ?? null;
  const appliedData = useMemo(
    () => applyOverlays(query.data, overlays),
    [query.data, overlays],
  );

  const detailFullscreen = useUIStore((state) => state.detailFullscreen);
  const prActionActive = useUIStore((state) => state.prActionActive);

  const prs = useMemo(() => {
    const loaded = (appliedData?.prs ?? []).filter(
      (pr) => prKey(pr) !== pinnedKey,
    );
    return scopedRepo
      ? loaded.filter(
          (pr) => pr.repo.toLowerCase() === scopedRepo.toLowerCase(),
        )
      : loaded;
  }, [appliedData?.prs, scopedRepo, pinnedKey]);
  const incompleteRepos = useMemo(
    () =>
      query.isPlaceholderData
        ? []
        : (appliedData?.incompleteRepos ?? []).filter(
            ({ repo }) =>
              !scopedRepo || repo.toLowerCase() === scopedRepo.toLowerCase(),
          ),
    [query.isPlaceholderData, appliedData?.incompleteRepos, scopedRepo],
  );
  const viewer = appliedData?.viewer.login ?? "";

  const filters = useUIStore((state) => state.prFilters);
  const setFilterQuery = useUIStore((state) => state.setFilterQuery);
  const toggleFilterFacet = useUIStore((state) => state.toggleFilterFacet);
  const setFilterFacet = useUIStore((state) => state.setFilterFacet);
  const toggleHideDrafts = useUIStore((state) => state.toggleHideDrafts);
  const clearPRFilters = useUIStore((state) => state.clearPRFilters);

  const visible = useMemo(() => filterPRs(prs, filters), [prs, filters]);
  const pollList = useCallback(async () => {
    const seq = beginPRListRead();
    try {
      const data = await getPRs({ tab: tabID, repo: null, refresh: true });
      receivePRList(queryClient, tabID, data, "background", seq);
    } catch {
      // A background read keeps the displayed list on failure.
    }
  }, [queryClient, tabID]);

  // A row can leave a review queue while still open. Check only missing
  // rows in the visible scope, including when a held poll predates the scope.
  const pendingAt = pendingQuery.dataUpdatedAt;
  useEffect(() => {
    if (!pending || root || detailFullscreen || prActionActive) return;
    const present = new Set(pending.prs.map(prKey));
    const incomplete = new Set(
      pending.incompleteRepos?.map((item) => item.repo),
    );
    let cancelled = false;
    async function verifyMissing() {
      for (const row of visible) {
        if (cancelled) return;
        const key = prKey(row);
        if (
          row.state !== "open" ||
          present.has(key) ||
          incomplete.has(row.repo)
        )
          continue;
        const { repo, number } = row;
        const queryKey = ["pr", repo, number];
        const detail = await queryClient
          .fetchQuery({
            queryKey,
            queryFn: () => getPR({ repo, number, refresh: true }),
            staleTime: Math.max(0, Date.now() - pendingAt + 1),
            retry: false,
          })
          .catch(() => null);
        const state = detail?.pr.state;
        if (!cancelled && (state === "merged" || state === "closed"))
          updatePRLists(queryClient, key, { state });
      }
    }
    void verifyMissing();
    return () => {
      cancelled = true;
    };
  }, [
    pending,
    pendingAt,
    root,
    detailFullscreen,
    prActionActive,
    visible,
    queryClient,
  ]);

  useLiveRefresh(
    !detailFullscreen && !prActionActive,
    query.data,
    () => void pollList(),
    undefined,
    pending,
  );

  // The key resets the body's cursor on a scope change.
  const scopeKey = `${tabID}:${scope.kind}:${scopedRepo ?? ""}`;
  const visibleDeckPRs = useMemo(
    () => withOwnerSummaries(visible, appliedData?.ownerSummaries),
    [visible, appliedData?.ownerSummaries],
  );
  const pinnedDeckPR = useMemo(
    () =>
      pinnedPR
        ? (withOwnerSummaries([pinnedPR], appliedData?.ownerSummaries)[0] ??
          null)
        : null,
    [pinnedPR, appliedData?.ownerSummaries],
  );
  const deck = useMemo(
    () => buildDeck(visibleDeckPRs, tabID, viewer),
    [visibleDeckPRs, tabID, viewer],
  );
  const chips = useMemo(() => filterChips(prs, filters), [prs, filters]);
  const orderedPRs = useMemo(
    () =>
      linkedOrder(
        prs,
        appliedData?.ownerSummaries,
        tabID,
        viewer,
        query.isPlaceholderData,
      ),
    [query.isPlaceholderData, prs, appliedData?.ownerSummaries, tabID, viewer],
  );
  const pendingChanges = useMemo(() => {
    if (!pending || !query.data) return 0;
    const scoped = (response: PRListResponse) =>
      scopedRepo
        ? {
            ...response,
            prs: response.prs.filter(
              (pr) => pr.repo.toLowerCase() === scopedRepo.toLowerCase(),
            ),
          }
        : response;
    return prListChangeCount(
      scoped(query.data),
      scoped(pending),
      tabID,
      overlays,
    );
  }, [pending, query.data, tabID, scopedRepo, overlays]);

  const [refreshing, setRefreshing] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [refreshFailure, setRefreshFailure] = useState<RefreshFailure | null>(
    null,
  );

  // Placeholder rows from the previous query key are not fresh for this tab.
  // A manual refresh or accepting a pending snapshot shows the skeleton while
  // rows are not safe to click.
  const isLoading =
    query.isPending || query.isPlaceholderData || refreshing || swapping;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setFiltersOpen(false);
    setSearchOpen(false);
    setRefreshFailure(null);
  }
  const listRef = useRef<HTMLDivElement | null>(null);
  const swapTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (swapTimer.current !== null) {
        window.clearTimeout(swapTimer.current);
        swapTimer.current = null;
      }
      setSwapping(false);
    },
    [tabID],
  );

  const selectedPR = useUIStore((state) => state.selectedPR);
  const detailOpen = useUIStore((state) => state.detailOpen);
  const selectPR = useUIStore((state) => state.selectPR);
  const setDetailIntent = useUIStore((state) => state.setDetailIntent);

  useEffect(() => {
    const current = getSettledPR(queryClient);
    if (!current) return;
    if (current.tabID !== "" && current.tabID !== tabID) {
      clearSettledPR(queryClient);
      return;
    }
    if (selectedPR && prKey(current.pr) !== selectedPR)
      clearSettledPR(queryClient);
  }, [queryClient, tabID, selectedPR]);

  const isFiltered = hasFacetFilters(filters) || filters.query.trim() !== "";

  const openSearch = useCallback(() => setSearchOpen(true), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const toggleFilters = useCallback(() => setFiltersOpen((open) => !open), []);
  const closeFilters = useCallback(() => setFiltersOpen(false), []);
  const focusList = useCallback(() => listRef.current?.focus(), [listRef]);

  // A failed manual refresh is stale as soon as any later read answers.
  const refreshError =
    refreshFailure && refreshFailure.listDataAt === query.dataUpdatedAt
      ? refreshFailure.message
      : null;

  const pickPR = useCallback(
    (pr: PR) => {
      selectPR(prKey(pr));
      // A row click opens Overview even when the same PR is selected.
      setDetailIntent({ prKey: prKey(pr), token: Date.now() });
      // The list row carries the fresh head; a cached detail from an older
      // commit is re-read instead of being shown as current.
      void syncPRHead(queryClient, pr).catch(() => {});
    },
    [queryClient, selectPR, setDetailIntent],
  );

  function clearAllFilters() {
    clearPRFilters();
    setFilterQuery("");
  }

  function removeChip(chip: FilterChip) {
    if (chip.section === "drafts") {
      toggleHideDrafts();
      return;
    }
    if (chip.clearSection) {
      setFilterFacet(chip.section, []);
      return;
    }
    toggleFilterFacet(chip.section, chip.value);
  }

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshFailure(null);
    const seq = beginPRListRead();
    try {
      const data = await getPRs({
        tab: tabID,
        repo: null,
        refresh: true,
      });
      const result = receivePRList(queryClient, tabID, data, "replace", seq);
      if (result === "stale") return;
      const open = selectedPR
        ? data.prs.find((item) => `${item.repo}#${item.number}` === selectedPR)
        : undefined;
      if (open && detailOpen) {
        // The list bypassed its cache; the open detail and diff must too.
        await refreshOpenPR(queryClient, open.repo, open.number);
      }
    } catch (error) {
      if (useUIStore.getState().prScope !== scope) return;
      setRefreshFailure({
        message: describeError(error),
        listDataAt: query.dataUpdatedAt,
      });
    } finally {
      setRefreshing(false);
    }
  }

  function acceptPending() {
    if (!pending || swapping) return;
    const scrollTop = listRef.current?.scrollTop ?? 0;
    const selected = selectedPR;
    setSwapping(true);
    if (swapTimer.current !== null) window.clearTimeout(swapTimer.current);
    swapTimer.current = window.setTimeout(() => {
      swapTimer.current = null;
      acceptPendingPRList(queryClient, tabID);
      setSwapping(false);
      requestAnimationFrame(() => {
        const node = listRef.current;
        if (!node) return;
        const row = selected
          ? document.getElementById(optionID(selected))
          : null;
        if (row) row.scrollIntoView({ block: "nearest" });
        else node.scrollTop = scrollTop;
        node.focus({ preventScroll: true });
      });
    }, SWAP_DELAY_MS);
  }

  return (
    <div className="flex h-full flex-col">
      <PRListToolbar
        tabLabel={label}
        mode={scope.kind}
        onBack={() => openPRScope({ kind: "repos" })}
        incompleteRepos={incompleteRepos}
        isLoading={isLoading}
        isFiltered={!root && isFiltered}
        shown={visible.length + (pinnedPR ? 1 : 0)}
        total={prs.length + (pinnedPR ? 1 : 0)}
        prs={prs}
        filters={filters}
        searchOpen={searchOpen}
        filtersOpen={filtersOpen}
        refreshing={refreshing}
        onOpenSearch={openSearch}
        onCloseSearch={closeSearch}
        onFocusList={focusList}
        onSetQuery={setFilterQuery}
        onToggleFilters={toggleFilters}
        onCloseFilters={closeFilters}
        onRefresh={() => void refresh()}
        onToggleFacet={toggleFilterFacet}
        onSetFacet={setFilterFacet}
        onToggleDrafts={toggleHideDrafts}
        onClearFilters={clearAllFilters}
      />

      {root ? (
        query.isError ? (
          <ErrorState
            title="Can’t load pull requests"
            message={describeError(query.error)}
            retrying={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <PRRepoList
            allLabel={allLabel}
            repos={repos}
            prs={prs}
            loading={isLoading}
            partial={incompleteRepos.length > 0}
          />
        )
      ) : (
        <>
          <PRFilterChips
            chips={chips}
            onRemove={removeChip}
            onClear={clearPRFilters}
          />

          {refreshError ? (
            <p
              role="alert"
              className="border-b border-line px-3 py-2 text-meta text-fg-muted"
            >
              {refreshError}
            </p>
          ) : null}

          {!isLoading && pending && pendingChanges > 0 ? (
            <div
              role="status"
              className="flex items-center justify-between gap-3 border-b border-line px-3 py-2 text-meta text-fg-muted"
            >
              <span>
                {pendingChanges === 1
                  ? "1 PR changed"
                  : `${pendingChanges} PRs changed`}
              </span>
              <Button variant="outline" onClick={acceptPending}>
                Update list
              </Button>
            </div>
          ) : null}

          <PRListBody
            key={scopeKey}
            grouped={scope.kind === "all"}
            query={query}
            listRef={listRef}
            deck={deck}
            linkedPRs={orderedPRs}
            incompleteRepos={incompleteRepos}
            prsCount={prs.length + (pinnedPR ? 1 : 0)}
            visibleCount={visible.length + (pinnedPR ? 1 : 0)}
            pinnedPR={pinnedDeckPR}
            refreshingKeys={refreshingKeys}
            filters={filters}
            isLoading={isLoading}
            tabLabel={label}
            repo={scopedRepo}
            selectedPR={selectedPR}
            onPick={pickPR}
            onRetry={() => void query.refetch()}
            onClearFilters={clearAllFilters}
            onDismiss={() => {
              if (filtersOpen) closeFilters();
              else if (selectedPR) selectPR(null);
              else openPRScope({ kind: "repos" });
            }}
            showLinkedTargets={linkedPRs}
          />
        </>
      )}
    </div>
  );
}
