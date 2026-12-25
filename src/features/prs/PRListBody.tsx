import { ChevronRight } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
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
  grouped,
  focusOnMount,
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
  grouped: boolean;
  focusOnMount: boolean;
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
  const groups = new Map<string, DeckPR[]>();
  if (grouped) {
    for (const { items } of sections) {
      for (const pr of items) {
        const group = groups.get(pr.repo);
        if (group) group.push(pr);
        else groups.set(pr.repo, [pr]);
      }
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
      : sections.flatMap((section) => section.items);

  const keys = rows.map(prKey);
  const isGrid = live;
  const byKey = new Map(rows.map((pr) => [prKey(pr), pr]));

  const [keyboard, setKeyboard] = useState(true);
  const { cursorKey, handleKeyDown, moveTo } = usePRListCursor({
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

  useEffect(() => {
    if (focusOnMount) listRef.current?.focus();
  }, [focusOnMount, listRef]);

  function renderRow(pr: DeckPR) {
    const key = prKey(pr);
    return (
      <DeckRow
        key={key}
        pr={pr}
        optionId={optionID(key)}
        cursor={cursorKey === key}
        selected={selectedPR === key}
        keyboard={keyboard}
        targets={targets?.get(key)}
        showDraftLabel={grouped}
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
      onKeyDown={(event) => {
        setKeyboard(true);
        handleKeyDown(event);
      }}
      onPointerMove={() => setKeyboard(false)}
      onPointerDown={() => setKeyboard(false)}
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
          {grouped
            ? [...groups].map(([repo, items]) => (
                <section key={repo} role="rowgroup">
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
                        className="group flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2.25 text-left text-ui font-semibold text-fg-body hover:bg-raised"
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
            : sections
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
          <div className="h-2.5 w-4 rounded-sm bg-line" />
          <div className="h-3 w-2/3 rounded-sm bg-line" />
        </div>
      ))}
    </div>
  );
}
