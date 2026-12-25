import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useMemo, type ReactNode, type RefObject } from "react";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Button, MicroLabel } from "../../components/ui";
import { describeError } from "../../lib/api";
import { cx } from "../../lib/cx";
import type { PR, PRListResponse } from "../../lib/types";
import { scrollEdgeClass, useScrollEdges } from "../../lib/useScrollEdges";
import { useUIStore, type PRFilters } from "../../stores/ui";
import { DeckRow } from "./DeckRow";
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
  tabLabel: string;
  repo: string | null;
  selectedPR: string | null;
  showLinkedTargets: boolean;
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

  const ordered = useMemo(
    () => deck.buckets.flatMap((bucket) => bucket.items.map(({ pr }) => pr)),
    [deck],
  );
  const targets = useMemo(
    () => (showLinkedTargets ? linkedTargets(ordered) : undefined),
    [ordered, showLinkedTargets],
  );
  const sections = [
    { label: "Ready", items: ordered.filter((pr) => !pr.isDraft) },
    { label: "Drafts", items: ordered.filter((pr) => pr.isDraft) },
  ];
  const rows = live ? sections.flatMap((section) => section.items) : [];
  const keys = rows.map(prKey);
  const isGrid = keys.length > 0;
  const byKey = new Map(rows.map((pr) => [prKey(pr), pr]));

  const { cursorKey, handleKeyDown } = usePRListCursor({
    keys,
    selectedKey: selectedPR,
    scrollRef: listRef,
    optionID,
    onOpen: (key) => {
      const pr = byKey.get(key);
      if (pr) onPick(pr);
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

  function renderRow(pr: DeckPR) {
    const key = prKey(pr);
    return (
      <DeckRow
        key={key}
        pr={pr}
        optionId={optionID(key)}
        cursor={cursorKey === key}
        selected={selectedPR === key}
        targets={targets?.get(key)}
        onClick={() => onPick(pr)}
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
        <div className="flex flex-col gap-1 py-2" role="presentation">
          {sections
            .filter(({ items }) => items.length > 0)
            .map(({ label, items }) => (
              <PRListSection
                key={label}
                label={label}
                items={items}
                renderRow={renderRow}
              />
            ))}
        </div>
      )}
    </div>
  );
}

function PRListSection({
  label,
  items,
  renderRow,
}: {
  label: string;
  items: DeckPR[];
  renderRow: (pr: DeckPR) => ReactNode;
}) {
  return (
    <section role="rowgroup">
      <div role="row">
        <div role="columnheader" className="flex h-10 items-center gap-2 px-4">
          <MicroLabel className="font-semibold! text-fg-muted!">
            {label}
          </MicroLabel>
          <span className="font-mono text-micro text-fg-faint tabular-nums">
            {items.length}
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-0.5" role="presentation">
        {items.map(renderRow)}
      </div>
    </section>
  );
}

function PRListSkeleton() {
  return (
    <div aria-hidden="true">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="flex h-10 items-center gap-2 px-4">
          <div className="h-2.5 w-4 rounded-sm bg-surface" />
          <div className="h-3 w-2/3 rounded-sm bg-surface" />
        </div>
      ))}
    </div>
  );
}
