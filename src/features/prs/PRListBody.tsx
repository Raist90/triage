import { ChevronRight } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type RefObject } from "react";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { Button } from "../../components/ui";
import { describeError } from "../../lib/api";
import { cx } from "../../lib/cx";
import type { PR, PRListResponse } from "../../lib/types";
import { scrollEdgeClass, useScrollEdges } from "../../lib/useScrollEdges";
import { useUIStore, type PRFilters } from "../../stores/ui";
import { DeckRow, PR_LIST_STACK, PR_ROW_INSET } from "./DeckRow";
import { prKey, type Deck, type DeckPR } from "./deck";
import { optionID } from "./deckPresentation";
import { linkedTargets } from "./linked/prLinks";
import { usePRListCursor } from "./usePRListCursor";

/**
 * The deck viewport. It stays mounted across loading, error and empty answers,
 * so the keyboard surface survives a filter that removes every row.
 */
export function PRListBody({
  query,
  grouped,
  listRef,
  deck,
  prsCount,
  visibleCount,
  filters,
  isLoading,
  tabLabel,
  repo,
  selectedPR,
  showLinkedTargets,
  onPick,
  onRetry,
  onClearFilters,
  onDismiss,
}: {
  grouped: boolean;
  query: UseQueryResult<PRListResponse, Error>;
  /** Focus and scroll container; also the grid while rows exist. */
  listRef: RefObject<HTMLDivElement | null>;
  deck: Deck;
  prsCount: number;
  visibleCount: number;
  filters: PRFilters;
  isLoading: boolean;
  tabLabel: string;
  repo: string | null;
  selectedPR: string | null;
  showLinkedTargets: boolean;
  onPick: (pr: PR) => void;
  onRetry: () => void;
  onClearFilters: () => void;
  onDismiss: () => void;
}) {
  const scrollEdges = useScrollEdges(listRef);
  const live = !isLoading && !query.isError && visibleCount > 0;

  const ordered = useMemo(
    () => deck.buckets.flatMap((bucket) => bucket.items.map(({ pr }) => pr)),
    [deck],
  );
  const targets = useMemo(
    () => (showLinkedTargets ? linkedTargets(ordered) : undefined),
    [ordered, showLinkedTargets],
  );
  const groups = new Map<string, DeckPR[]>();
  if (grouped) {
    for (const pr of ordered) {
      const group = groups.get(pr.repo);
      if (group) group.push(pr);
      else groups.set(pr.repo, [pr]);
    }
  }
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [previousFilters, setPreviousFilters] = useState(filters);
  if (previousFilters !== filters) {
    setPreviousFilters(filters);
    setCollapsed(
      (previous) => new Set([...previous].filter((repo) => !groups.has(repo))),
    );
  }
  const rows = !live
    ? []
    : grouped
      ? [...groups].flatMap(([repo, items]) =>
          collapsed.has(repo) ? [] : items,
        )
      : ordered;

  const keys = rows.map(prKey);
  const isGrid = live;
  const byKey = new Map(rows.map((pr) => [prKey(pr), pr]));

  const { cursorKey, handleKeyDown, moveTo } = usePRListCursor({
    keys,
    selectedKey: selectedPR,
    optionID,
    onOpen: (key) => {
      const pr = byKey.get(key);
      if (pr) onPick(pr);
    },
    onDismiss,
  });

  // Returning from the detail panel restores keyboard focus to the list, so
  // Enter can reopen the selected row.
  const detailOpen = useUIStore((state) => state.detailOpen);
  useEffect(() => {
    if (!detailOpen) listRef.current?.focus();
  }, [detailOpen, listRef]);

  useEffect(() => {
    listRef.current?.focus();
  }, [listRef]);

  function renderRow(pr: DeckPR) {
    const key = prKey(pr);
    return (
      <DeckRow
        key={key}
        pr={pr}
        optionId={optionID(key)}
        cursor={cursorKey === key}
        selected={selectedPR === key}
        targets={targets ? (targets.get(key) ?? []) : undefined}
        onClick={() => {
          moveTo(key);
          onPick(pr);
        }}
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
        "group/grid min-h-0 flex-1 overflow-y-auto",
        cursorKey && "outline-none",
        grouped && "scroll-pt-10",
        scrollEdgeClass(scrollEdges),
      )}
    >
      {isLoading && !query.isError ? (
        <PRListSkeleton grouped={grouped} />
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
          action={
            <Button variant="outline" onClick={onClearFilters} className="mt-1">
              Clear filters
            </Button>
          }
        />
      ) : (
        <div className={PR_LIST_STACK} role="presentation">
          {grouped
            ? [...groups].map(([repo, items]) => (
                <section
                  key={repo}
                  role="rowgroup"
                  className="flex flex-col gap-1"
                >
                  <div role="row" className="sticky top-0 z-10 bg-surface px-2">
                    <div role="columnheader">
                      <button
                        type="button"
                        aria-expanded={!collapsed.has(repo)}
                        onClick={() =>
                          setCollapsed((previous) => {
                            const next = new Set(previous);
                            if (next.has(repo)) next.delete(repo);
                            else next.add(repo);
                            return next;
                          })
                        }
                        className="group flex w-full items-center gap-2 rounded-sm px-2.5 py-2.25 text-left text-ui font-semibold text-fg-body hover:bg-raised"
                      >
                        <ChevronRight
                          className="size-3 shrink-0 text-fg-muted group-aria-expanded:rotate-90"
                          aria-hidden
                        />
                        <span className="truncate">{repo}</span>
                        <span className="ml-auto font-mono text-micro text-fg-muted tabular-nums">
                          {items.length}
                        </span>
                      </button>
                    </div>
                  </div>
                  {!collapsed.has(repo) && items.map(renderRow)}
                </section>
              ))
            : ordered.map(renderRow)}
        </div>
      )}
    </div>
  );
}

function PRListSkeleton({ grouped }: { grouped: boolean }) {
  return (
    <div aria-hidden="true" className={PR_LIST_STACK}>
      {grouped
        ? Array.from({ length: 3 }, (_, group) => (
            <div key={group} className="flex flex-col gap-1">
              <div className="flex items-center gap-2 px-4.5 py-2.25">
                <Skeleton className="size-3 shrink-0" />
                <Skeleton className="h-3 w-28" />
                <Skeleton className="ml-auto h-3 w-4" />
              </div>
              {Array.from({ length: 3 }, (_, index) => (
                <SkeletonRow key={index} />
              ))}
            </div>
          ))
        : Array.from({ length: 8 }, (_, index) => <SkeletonRow key={index} />)}
    </div>
  );
}

function SkeletonRow() {
  return (
    <div className={PR_ROW_INSET}>
      <span className="mt-0.5 size-3.5 shrink-0">
        <Skeleton className="size-full" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex h-4.5 items-center">
          <Skeleton className="h-3 w-2/3" />
        </span>
        <span className="mt-0.5 flex h-3.5 items-center gap-1.5">
          <Skeleton className="h-2 w-8" />
          <Skeleton className="h-2 w-16" />
        </span>
      </span>
    </div>
  );
}
