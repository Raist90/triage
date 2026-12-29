import { ChevronRight } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type RefObject } from "react";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Button } from "../../components/ui";
import { describeError } from "../../lib/api";
import { cx } from "../../lib/cx";
import type { PR, PRListResponse } from "../../lib/types";
import { scrollEdgeClass, useScrollEdges } from "../../lib/useScrollEdges";
import { useUIStore, type PRFilters } from "../../stores/ui";
import { PRStack } from "./PRStack";
import { hasFacetFilters } from "./prFilters";
import { DeckRow, type StackRow } from "./DeckRow";
import { prKey, type Deck, type DeckPR } from "./deck";
import { optionID } from "./deckPresentation";
import {
  linearStacks,
  linkedTargets,
  listEntries,
  type ListEntry,
} from "./linked/prLinks";
import { usePRListCursor } from "./usePRListCursor";

/**
 * The deck viewport. It stays mounted across loading, error and empty answers,
 * so the keyboard surface survives a filter that removes every row.
 */
export function PRListBody({
  query,
  grouped,
  showAuthor,
  listRef,
  deck,
  linkedPRs,
  incompleteRepos,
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
  showAuthor: boolean;
  query: UseQueryResult<PRListResponse, Error>;
  /** Focus and scroll container; also the grid while rows exist. */
  listRef: RefObject<HTMLDivElement | null>;
  deck: Deck;
  linkedPRs: DeckPR[];
  incompleteRepos: PRListResponse["incompleteRepos"];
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
  const links = useMemo(() => {
    if (!showLinkedTargets) return;
    const targets = linkedTargets(linkedPRs);
    const stacks = incompleteRepos?.length
      ? undefined
      : linearStacks(linkedPRs, targets);
    return { targets, stacks };
  }, [showLinkedTargets, linkedPRs, incompleteRepos]);
  const matching = new Set(ordered.map(prKey));
  const entries = useMemo(
    () => listEntries(ordered, links?.stacks ?? []),
    [ordered, links],
  );
  const groups = new Map<string, ListEntry[]>();
  if (grouped) {
    for (const entry of entries) {
      const repo = entry.baseRepo;
      const group = groups.get(repo);
      if (group) group.push(entry);
      else groups.set(repo, [entry]);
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
  const visibleEntries = !live
    ? []
    : grouped
      ? [...groups].flatMap(([repo, items]) =>
          collapsed.has(repo) ? [] : items,
        )
      : entries;

  const isGrid = live;
  const choices = useUIStore((state) => state.stackExpansion);
  const setExpanded = useUIStore((state) => state.setStackExpanded);
  const filtered = !!filters.query.trim() || hasFacetFilters(filters);
  // Search and linked navigation reveal a path without overwriting session choices.
  const [folds, setFolds] = useState({
    filters,
    selectedPR,
    bases: new Set<string>(),
  });
  if (folds.filters !== filters || folds.selectedPR !== selectedPR)
    setFolds({ filters, selectedPR, bases: new Set() });
  // Keep a stack open if a background refresh takes it past four members.
  const [small, setSmall] = useState(new Set<string>());
  const byKey = new Map<string, DeckPR>();
  const stackByRow = new Map<string, ListEntry>();
  const open = new Set<ListEntry>();
  const newlySmall: string[] = [];
  for (const entry of visibleEntries) {
    const { members } = entry;
    const base = prKey(members[members.length - 1]);
    if (members.length > 1) {
      if (!filtered && members.length <= 4 && !small.has(base))
        newlySmall.push(base);
      const reveal =
        filtered ||
        (selectedPR !== base && members.some((pr) => prKey(pr) === selectedPR));
      const expanded = reveal
        ? !folds.bases.has(base)
        : (choices[base] ?? (members.length <= 4 || small.has(base)));
      if (expanded) open.add(entry);
      else {
        byKey.set(base, members[members.length - 1]);
        stackByRow.set(base, entry);
        continue;
      }
    }
    for (const pr of members) {
      byKey.set(prKey(pr), pr);
      if (members.length > 1) stackByRow.set(prKey(pr), entry);
    }
  }
  if (newlySmall.length) setSmall(new Set([...small, ...newlySmall]));
  const keys = [...byKey.keys()];

  function pick(key: string) {
    const pr = byKey.get(key);
    if (!pr) return;
    moveTo(key);
    onPick(pr);
  }

  const { cursorKey, handleKeyDown, moveTo } = usePRListCursor({
    keys,
    selectedKey: selectedPR,
    optionID,
    onOpen: pick,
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

  function toggle(entry: ListEntry) {
    const base = prKey(entry.members[entry.members.length - 1]);
    const expanded = !open.has(entry);
    if (!filtered) setExpanded(base, expanded);
    const bases = new Set(folds.bases);
    if (expanded) bases.delete(base);
    else bases.add(base);
    setFolds({ filters, selectedPR, bases });
    moveTo(base);
    listRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() =>
      document
        .getElementById(optionID(base))
        ?.scrollIntoView({ block: "nearest" }),
    );
  }

  function renderEntry(entry: ListEntry) {
    const { members } = entry;
    if (!links || members.length === 1) return renderRow(entry, members[0]);
    return (
      <PRStack
        key={prKey(members[members.length - 1])}
        members={members}
        targets={links.targets}
        expanded={open.has(entry)}
        selectedPR={selectedPR}
        toggle={() => toggle(entry)}
        pick={(key) => {
          listRef.current?.focus({ preventScroll: true });
          document
            .getElementById(optionID(key))
            ?.scrollIntoView({ block: "nearest" });
          pick(key);
        }}
        renderRow={(pr, stack) => renderRow(entry, pr, stack)}
      />
    );
  }

  function renderRow(entry: ListEntry, pr: DeckPR, stack?: StackRow) {
    const key = prKey(pr);
    return (
      <DeckRow
        key={key}
        pr={pr}
        optionId={optionID(key)}
        cursor={cursorKey === key}
        selected={selectedPR === key}
        muted={!matching.has(key)}
        showAuthor={showAuthor}
        qualify={pr.repo !== entry.baseRepo}
        stack={stack}
        targets={links ? (links.targets.get(key) ?? []) : undefined}
        onClick={() => pick(key)}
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
        const entry = cursorKey && stackByRow.get(cursorKey);
        if (
          event.currentTarget === event.target &&
          entry &&
          event.key === (open.has(entry) ? "ArrowLeft" : "ArrowRight")
        ) {
          event.preventDefault();
          toggle(entry);
        } else handleKeyDown(event);
      }}
      className={cx(
        "group/grid min-h-0 flex-1 overflow-y-auto",
        cursorKey && "outline-none",
        grouped && "scroll-pt-10",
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
                <section
                  key={repo}
                  role="rowgroup"
                  className="flex flex-col gap-1 not-first:mt-2"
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
                        className="group flex w-full items-center gap-2.5 rounded-sm p-2.5 text-left font-mono text-meta font-semibold text-fg-body hover:bg-raised hover:text-fg motion-safe:transition-colors motion-safe:duration-100"
                      >
                        <ChevronRight
                          className="size-3 shrink-0 text-fg-muted group-aria-expanded:rotate-90 motion-safe:transition-transform motion-safe:duration-150"
                          aria-hidden
                        />
                        <span className="truncate" title={repo}>
                          {repo}
                        </span>
                        <span className="ml-auto shrink-0 rounded-md bg-fg/5 px-1.5 py-0.5 text-micro font-normal text-fg-body tabular-nums">
                          {
                            items
                              .flatMap((item) => item.members)
                              .filter((pr) => matching.has(prKey(pr))).length
                          }
                        </span>
                      </button>
                    </div>
                  </div>
                  {!collapsed.has(repo) && items.map(renderEntry)}
                </section>
              ))
            : entries.map(renderEntry)}
        </div>
      )}
    </div>
  );
}

function PRListSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-1 py-2">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="mx-2 flex h-14.5 items-start gap-2 p-2.5">
          <div className="mt-0.5 size-3.5 rounded-sm bg-line" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <div className="h-3 w-2/3 rounded-sm bg-line" />
            <div className="h-2 w-1/2 rounded-sm bg-line" />
          </div>
        </div>
      ))}
    </div>
  );
}
