import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { ErrorState } from "../../components/ErrorState";
import { PRRepoList } from "./PRRepoList";
import { describeError, getPRs } from "../../lib/api";
import { useLiveRefresh } from "../../lib/liveRefresh";
import { refreshOpenPR, syncPRHead } from "../../lib/prRefresh";
import type { PR, PRTabID, Repo } from "../../lib/types";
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
import { linkedOrder } from "./linked/prLinks";

import { readLinkedPRsFlag } from "./linked/linkedPRsFlag";

const allLabels: Record<PRTabID, string> = {
  mine: "All my PRs",
  review: "All review requests",
  all: "All open PRs",
};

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
  const queryKey = ["prs", null, tabID] as const;

  // A live re-read is meant to see GitHub's current answer, not the server's
  // cached one, so the next fetch bypasses the TTLs by reading this flag.
  const liveRefetch = useRef(false);
  const query = useQuery({
    queryKey,
    queryFn: () => {
      const refresh = liveRefetch.current;
      liveRefetch.current = false;
      return getPRs({ tab: tabID, repo: null, refresh });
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

  const prs = useMemo(() => {
    const loaded = query.data?.prs ?? [];
    return scopedRepo
      ? loaded.filter(
          (pr) => pr.repo.toLowerCase() === scopedRepo.toLowerCase(),
        )
      : loaded;
  }, [query.data, scopedRepo]);
  const incompleteRepos = useMemo(
    () =>
      query.isPlaceholderData
        ? []
        : (query.data?.incompleteRepos ?? []).filter(
            ({ repo }) =>
              !scopedRepo || repo.toLowerCase() === scopedRepo.toLowerCase(),
          ),
    [query.isPlaceholderData, query.data?.incompleteRepos, scopedRepo],
  );
  const viewer = query.data?.viewer.login ?? "";

  const filters = useUIStore((state) => state.prFilters);
  const setFilterQuery = useUIStore((state) => state.setFilterQuery);
  const toggleFilterFacet = useUIStore((state) => state.toggleFilterFacet);
  const setFilterFacet = useUIStore((state) => state.setFilterFacet);
  const toggleHideDrafts = useUIStore((state) => state.toggleHideDrafts);
  const clearPRFilters = useUIStore((state) => state.clearPRFilters);

  const visible = useMemo(() => filterPRs(prs, filters), [prs, filters]);
  // The key resets the body's cursor on a scope change.
  const scopeKey = `${tabID}:${scope.kind}:${scopedRepo ?? ""}`;
  const visibleDeckPRs = useMemo(
    () => withOwnerSummaries(visible, query.data?.ownerSummaries),
    [visible, query.data?.ownerSummaries],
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
        query.data?.ownerSummaries,
        tabID,
        viewer,
        query.isPlaceholderData,
      ),
    [query.isPlaceholderData, prs, query.data?.ownerSummaries, tabID, viewer],
  );

  // Placeholder rows from the previous query key are not fresh for this tab.
  const isLoading = query.isPending || query.isPlaceholderData;

  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailure, setRefreshFailure] = useState<RefreshFailure | null>(
    null,
  );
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
    setRefreshing(true);
    setRefreshFailure(null);
    try {
      const data = await getPRs({
        tab: tabID,
        repo: null,
        refresh: true,
      });
      queryClient.setQueryData(queryKey, data);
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

  return (
    <div className="flex h-full flex-col">
      <PRListToolbar
        tabLabel={label}
        mode={scope.kind}
        onBack={() => openPRScope({ kind: "repos" })}
        incompleteRepos={incompleteRepos}
        isLoading={isLoading}
        isFiltered={!root && isFiltered}
        shown={visible.length}
        total={prs.length}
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

          <PRListBody
            key={scopeKey}
            showAuthor={tabID !== "mine"}
            grouped={scope.kind === "all"}
            query={query}
            listRef={listRef}
            deck={deck}
            linkedPRs={orderedPRs}
            incompleteRepos={incompleteRepos}
            prsCount={prs.length}
            visibleCount={visible.length}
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
