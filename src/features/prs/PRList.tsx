import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState, type RefObject } from "react";
import { describeError, getPRs } from "../../lib/api";
import { useLiveRefresh } from "../../lib/liveRefresh";
import { refreshOpenPR, syncPRHead } from "../../lib/prRefresh";
import type { PR, PRListResponse, PRTabID } from "../../lib/types";
import { useUIStore, type PRFilters } from "../../stores/ui";
import { PRFilterChips } from "./PRFilterChips";
import { PRListBody } from "./PRListBody";
import { PRListToolbar } from "./PRListToolbar";
import {
  filterChips,
  filterPRs,
  hasFacetFilters,
  type FilterChip,
} from "./prFilters";
import {
  buildDeck,
  prKey,
  withOwnerSummaries,
  type Deck,
  type DeckBucketID,
} from "./deck";

import { LinkedPRListBody } from "./linked/LinkedPRListBody";
import { readLinkedPRsFlag } from "./linked/linkedPRsFlag";

type RefreshFailure = {
  message: string;
  /** The list's dataUpdatedAt when the manual refresh failed. */
  listDataAt: number;
};

export function PRList({
  tabID,
  tabLabel,
  repo,
}: {
  tabID: PRTabID;
  tabLabel: string;
  repo: string | null;
}) {
  const [linkedPRs] = useState(readLinkedPRsFlag);
  const queryClient = useQueryClient();
  const queryKey = ["prs", repo, tabID] as const;

  // A live re-read is meant to see GitHub's current answer, not the server's
  // cached one, so the next fetch bypasses the TTLs by reading this flag.
  const liveRefetch = useRef(false);
  const query = useQuery({
    queryKey,
    queryFn: () => {
      const refresh = liveRefetch.current;
      liveRefetch.current = false;
      return getPRs({ tab: tabID, repo, refresh });
    },
    placeholderData: keepPreviousData,
  });

  // The visible list is the only list worth refreshing; the hook pauses it when
  // the window is not focused and backs off while GitHub reports no change.
  // Fullscreen hides the list without unmounting it, so its polls stop too.
  const detailFullscreen = useUIStore((state) => state.detailFullscreen);
  useLiveRefresh(!detailFullscreen, query.data, query.refetch, () => {
    liveRefetch.current = true;
  });

  const prs = useMemo(() => query.data?.prs ?? [], [query.data]);
  const incompleteRepos = query.isPlaceholderData
    ? []
    : (query.data?.incompleteRepos ?? []);
  const viewer = query.data?.viewer.login ?? "";

  const filters = useUIStore((state) => state.prFilters);
  const setFilterQuery = useUIStore((state) => state.setFilterQuery);
  const toggleFilterFacet = useUIStore((state) => state.toggleFilterFacet);
  const setFilterFacet = useUIStore((state) => state.setFilterFacet);
  const toggleHideDrafts = useUIStore((state) => state.toggleHideDrafts);
  const clearPRFilters = useUIStore((state) => state.clearPRFilters);

  const visible = useMemo(() => filterPRs(prs, filters), [prs, filters]);
  // Keying the surface by tab/repo resets local state (cursor, collapse) on a
  // scope change without an effect.
  const scopeKey = `${tabID}:${repo ?? ""}`;
  const visibleDeckPRs = useMemo(
    () => withOwnerSummaries(visible, query.data?.ownerSummaries),
    [visible, query.data?.ownerSummaries],
  );
  const deck = useMemo(
    () => buildDeck(visibleDeckPRs, tabID, viewer),
    [visibleDeckPRs, tabID, viewer],
  );
  const chips = useMemo(() => filterChips(prs, filters), [prs, filters]);

  // Placeholder rows from the previous query key are not fresh for this tab.
  const isLoading = query.isPending || query.isPlaceholderData;

  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailure, setRefreshFailure] = useState<RefreshFailure | null>(
    null,
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selectedPR = useUIStore((state) => state.selectedPR);
  const detailOpen = useUIStore((state) => state.detailOpen);
  const selectPR = useUIStore((state) => state.selectPR);
  const setDetailIntent = useUIStore((state) => state.setDetailIntent);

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
    (pr: PR, preserveDetail = false) => {
      selectPR(prKey(pr), preserveDetail);
      // A row click opens the document with Context collapsed. Clearing any open
      // Context from the same PR is the remount's job.
      setDetailIntent({ prKey: prKey(pr), token: Date.now() });
      // The list row carries the fresh head; a cached detail from an older
      // commit is re-read instead of being shown as current.
      void syncPRHead(queryClient, pr).catch(() => {});
    },
    [queryClient, selectPR, setDetailIntent],
  );

  const reanchorSelection = useCallback(
    (pr: PR | null) => {
      if (pr) pickPR(pr, true);
      else selectPR(null);
    },
    [pickPR, selectPR],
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
    setRefreshing(true);
    setRefreshFailure(null);
    try {
      const data = await getPRs({ tab: tabID, repo, refresh: true });
      queryClient.setQueryData(queryKey, data);
      const open = selectedPR
        ? data.prs.find((item) => `${item.repo}#${item.number}` === selectedPR)
        : undefined;
      if (open && detailOpen) {
        // The list bypassed its cache; the open detail and diff must too.
        await refreshOpenPR(queryClient, open.repo, open.number);
      }
    } catch (error) {
      setRefreshFailure({
        message: describeError(error),
        listDataAt: query.dataUpdatedAt,
      });
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <PRListToolbar
        tabLabel={tabLabel}
        incompleteRepos={incompleteRepos}
        isLoading={isLoading}
        isFiltered={isFiltered}
        shown={visible.length}
        total={prs.length}
        repo={repo}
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

      <PRListDeck
        key={scopeKey}
        linkedPRs={linkedPRs}
        query={query}
        listRef={listRef}
        deck={deck}
        prsCount={prs.length}
        visibleCount={visible.length}
        filters={filters}
        isLoading={isLoading}
        tabID={tabID}
        tabLabel={tabLabel}
        repo={repo}
        selectedPR={selectedPR}
        onPick={pickPR}
        onRetry={() => void query.refetch()}
        onClearFilters={clearAllFilters}
        onOpenSearch={openSearch}
        onToggleFilters={toggleFilters}
        onCloseFilters={closeFilters}
        onClearSelection={() => selectPR(null)}
        viewer={viewer}
        onReanchorSelection={reanchorSelection}
      />

      <div className="flex h-11 shrink-0 items-center justify-between border-t border-line px-3 font-mono text-micro text-fg-faint">
        <span className="tabular-nums">
          {isLoading
            ? "Loading…"
            : isFiltered
              ? `${visible.length} of ${prs.length} ${incompleteRepos.length ? "loaded" : "open"}`
              : `${visible.length} ${incompleteRepos.length ? "loaded" : "open"}`}
        </span>
        <span>j k move · enter open · f filter</span>
      </div>
    </div>
  );
}

function PRListDeck({
  linkedPRs,
  query,
  listRef,
  deck,
  prsCount,
  visibleCount,
  filters,
  isLoading,
  tabID,
  tabLabel,
  repo,
  selectedPR,
  onPick,
  onRetry,
  onClearFilters,
  onOpenSearch,
  onToggleFilters,
  onCloseFilters,
  onClearSelection,
  viewer,
  onReanchorSelection,
}: {
  linkedPRs: boolean;
  query: UseQueryResult<PRListResponse, Error>;
  listRef: RefObject<HTMLDivElement | null>;
  deck: Deck;
  prsCount: number;
  visibleCount: number;
  filters: PRFilters;
  isLoading: boolean;
  tabID: PRTabID;
  tabLabel: string;
  repo: string | null;
  selectedPR: string | null;
  onPick: (pr: PR) => void;
  onRetry: () => void;
  onClearFilters: () => void;
  onOpenSearch: () => void;
  onToggleFilters: () => void;
  onCloseFilters: () => void;
  onClearSelection: () => void;
  viewer: string;
  onReanchorSelection: (pr: PR | null) => void;
}) {
  const [collapsed, setCollapsed] = useState<
    Partial<Record<DeckBucketID, boolean>>
  >({});
  const onToggleBucket = useCallback((id: DeckBucketID) => {
    setCollapsed((current) => ({ ...current, [id]: !current[id] }));
  }, []);

  if (tabID === "mine" && linkedPRs) {
    return (
      <LinkedPRListBody
        query={query}
        listRef={listRef}
        deck={deck}
        prsCount={prsCount}
        visibleCount={visibleCount}
        filters={filters}
        isLoading={isLoading}
        tabID={tabID}
        tabLabel={tabLabel}
        repo={repo}
        selectedPR={selectedPR}
        onPick={onPick}
        onRetry={onRetry}
        onClearFilters={onClearFilters}
        onOpenSearch={onOpenSearch}
        onToggleFilters={onToggleFilters}
        onCloseFilters={onCloseFilters}
        onClearSelection={onClearSelection}
        collapsed={collapsed}
        onToggleBucket={onToggleBucket}
        viewer={viewer}
        onReanchorSelection={onReanchorSelection}
      />
    );
  }

  return (
    <PRListBody
      query={query}
      listRef={listRef}
      deck={deck}
      prsCount={prsCount}
      visibleCount={visibleCount}
      filters={filters}
      isLoading={isLoading}
      tabID={tabID}
      tabLabel={tabLabel}
      repo={repo}
      selectedPR={selectedPR}
      onPick={onPick}
      onRetry={onRetry}
      onClearFilters={onClearFilters}
      onOpenSearch={onOpenSearch}
      onToggleFilters={onToggleFilters}
      onCloseFilters={onCloseFilters}
      onClearSelection={onClearSelection}
      collapsed={collapsed}
      onToggleBucket={onToggleBucket}
    />
  );
}
