import type { UseQueryResult } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, type ReactNode, type RefObject } from "react";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Button, MicroLabel } from "../../components/ui";
import { describeError } from "../../lib/api";
import { cx } from "../../lib/cx";
import type { PR, PRListResponse, PRTabID } from "../../lib/types";
import { scrollEdgeClass, useScrollEdges } from "../../lib/useScrollEdges";
import { useUIStore, type PRFilters } from "../../stores/ui";
import { DeckRow } from "./DeckRow";
import { DraftRow } from "./DraftRow";
import { prKey, type Deck, type DeckBucketID } from "./deck";
import { optionID, type DeckRowEntry } from "./deckPresentation";
import { linkedTargets } from "./linked/prLinks";
import { usePRListCursor } from "./usePRListCursor";

/**
 * The deck viewport. It stays mounted across loading, error and empty answers,
 * so the keyboard surface survives a filter that removes every row.
 */
export function PRListBody({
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
  showLinkedTargets,
  collapsed,
  onToggleBucket,
  onPick,
  onRetry,
  onClearFilters,
  onOpenSearch,
  onToggleFilters,
  onCloseFilters,
  onClearSelection,
}: {
  query: UseQueryResult<PRListResponse, Error>;
  /** Focus and scroll container; also the grid while rows exist. */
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
  showLinkedTargets: boolean;
  collapsed: Partial<Record<DeckBucketID, boolean>>;
  onToggleBucket: (id: DeckBucketID) => void;
  onPick: (pr: PR) => void;
  onRetry: () => void;
  onClearFilters: () => void;
  onOpenSearch: () => void;
  onToggleFilters: () => void;
  onCloseFilters: () => void;
  onClearSelection: () => void;
}) {
  const scrollEdges = useScrollEdges(listRef);
  const live = !isLoading && !query.isError && visibleCount > 0;

  const targets = useMemo(() => {
    if (!showLinkedTargets) return undefined;
    const visiblePRs = deck.buckets.flatMap((bucket) =>
      collapsed[bucket.id] ? [] : bucket.items.map(({ pr }) => pr),
    );
    return linkedTargets(visiblePRs);
  }, [collapsed, deck, showLinkedTargets]);

  const buckets = deck.buckets.map((bucket) => ({
    ...bucket,
    items: bucket.items.map(({ pr }): DeckRowEntry => ({
      pr,
      bucket: bucket.id,
      useDraftRow: bucket.id === "drafts",
      targets: targets?.get(prKey(pr)),
    })),
  }));
  const rows = live
    ? buckets.flatMap((bucket) => (collapsed[bucket.id] ? [] : bucket.items))
    : [];
  const keys = rows.map((row) => prKey(row.pr));
  const isGrid = keys.length > 0;
  const byKey = new Map(rows.map((row) => [prKey(row.pr), row]));

  const { cursorKey, handleKeyDown } = usePRListCursor({
    keys,
    selectedKey: selectedPR,
    scrollRef: listRef,
    optionID,
    onOpen: (key) => {
      const row = byKey.get(key);
      if (row) onPick(row.pr);
    },
    onSearch: onOpenSearch,
    onToggleFilters,
    onDismiss: () => {
      onCloseFilters();
      onClearSelection();
    },
  });

  // Returning from the detail panel restores keyboard focus to the list, so
  // Enter can reopen the selected row.
  const detailOpen = useUIStore((state) => state.detailOpen);
  useEffect(() => {
    if (!detailOpen) listRef.current?.focus();
  }, [detailOpen, listRef]);

  function renderRow(row: DeckRowEntry) {
    const key = prKey(row.pr);
    if (row.useDraftRow) {
      return (
        <DraftRow
          key={key}
          pr={row.pr}
          optionId={optionID(key)}
          cursor={cursorKey === key}
          selected={selectedPR === key}
          tab={tabID}
          showRepo={repo === null}
          targets={row.targets}
          onPick={() => onPick(row.pr)}
        />
      );
    }
    return (
      <DeckRow
        key={key}
        pr={row.pr}
        optionId={optionID(key)}
        cursor={cursorKey === key}
        selected={selectedPR === key}
        tab={tabID}
        bucket={row.bucket}
        showRepo={repo === null}
        targets={row.targets}
        onClick={() => onPick(row.pr)}
      />
    );
  }

  return (
    <div
      ref={listRef}
      role={isGrid ? "grid" : "group"}
      aria-label={`${tabLabel} pull requests`}
      aria-activedescendant={
        isGrid && cursorKey ? optionID(cursorKey) : undefined
      }
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className={cx(
        "min-h-0 flex-1 overflow-y-auto outline-none",
        scrollEdgeClass(scrollEdges),
      )}
    >
      {isLoading && !query.isError ? (
        <PRListSkeleton />
      ) : query.isError ? (
        <ErrorState
          title="Can’t load pull requests"
          message={describeError(query.error)}
          retrying={query.isFetching}
          onRetry={onRetry}
        />
      ) : prsCount === 0 ? (
        <EmptyState
          title={`No pull requests in ${tabLabel}`}
          description={`Nothing open in ${repo ?? "All repos"}.`}
          footnote="Refresh pulls fresh data from GitHub."
        />
      ) : visibleCount === 0 ? (
        <EmptyState
          title="No pull requests match"
          description={
            filters.query
              ? `Nothing matches “${filters.query}” in ${repo ?? "All repos"}.`
              : `No open pull requests match the current filters in ${repo ?? "All repos"}.`
          }
          footnote="Press / to search, f to change filters."
          action={
            <Button variant="outline" onClick={onClearFilters} className="mt-1">
              Clear filters
            </Button>
          }
        />
      ) : (
        buckets.map((bucket) => (
          <PRListBucket
            key={bucket.id}
            bucket={bucket}
            isCollapsed={collapsed[bucket.id] === true}
            isGrid={isGrid}
            onToggle={() => onToggleBucket(bucket.id)}
            renderRow={renderRow}
          />
        ))
      )}
    </div>
  );
}

function PRListBucket({
  bucket,
  isCollapsed,
  isGrid,
  onToggle,
  renderRow,
}: {
  bucket: Deck<DeckRowEntry>["buckets"][number];
  isCollapsed: boolean;
  isGrid: boolean;
  onToggle: () => void;
  renderRow: (row: DeckRowEntry) => ReactNode;
}) {
  return (
    <section
      role={isGrid ? "rowgroup" : undefined}
      className="group/bucket px-2 pb-1"
    >
      <div role={isGrid ? "row" : undefined}>
        <div role={isGrid ? "columnheader" : undefined}>
          <button
            type="button"
            aria-expanded={!isCollapsed}
            onClick={onToggle}
            className="flex w-full items-center gap-2 border-line px-1 py-2 text-left group-not-first/bucket:border-t"
          >
            <MicroLabel className="text-fg-muted">{bucket.label}</MicroLabel>
            <span className="inline-flex h-3.5 items-center rounded-[3px] bg-fg/5 px-1 font-mono text-micro text-fg-faint tabular-nums">
              {bucket.count}
            </span>
            <ChevronDown
              className={cx(
                "ml-auto size-3.5 text-fg-faint transition-transform",
                isCollapsed && "-rotate-90",
              )}
              aria-hidden
            />
          </button>
        </div>
      </div>

      {isCollapsed ? null : (
        <div className="flex flex-col">{bucket.items.map(renderRow)}</div>
      )}
    </section>
  );
}

function PRListSkeleton() {
  return (
    <div aria-hidden="true">
      {Array.from({ length: 8 }, (_, index) => (
        <div
          key={index}
          className="flex h-13 flex-col justify-center gap-2 border-b border-line px-3"
        >
          <div className="h-3 w-2/3 shimmer rounded-sm" />
          <div className="h-2.5 w-1/3 shimmer rounded-sm" />
        </div>
      ))}
    </div>
  );
}
