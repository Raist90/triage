import type { UseQueryResult } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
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
import { DraftRow } from "./DraftRow";
import {
  bucketFor,
  prKey,
  type Deck,
  type DeckBucketID,
  type DeckGroup,
  type DeckPR,
} from "./deck";
import { usePRListCursor } from "./usePRListCursor";

type AnchorRow = {
  role: "anchor";
  pr: DeckPR;
  bucket: DeckBucketID;
  group: DeckGroup;
  expanded: boolean;
};

type ChildRow = {
  role: "child";
  pr: DeckPR;
  bucket: DeckBucketID;
  group: DeckGroup;
};

type VisibleRow =
  { role: "pr"; pr: DeckPR; bucket: DeckBucketID } | AnchorRow | ChildRow;

type VisibleItem =
  | { kind: "row"; row: VisibleRow }
  | { kind: "group"; key: string; anchor: AnchorRow; children: ChildRow[] };

const optionID = (key: string) =>
  `pr-option-${key.replace(/[^A-Za-z0-9_-]+/g, "-")}`;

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
  viewer,
  selectedPR,
  allPRs,
  allGroups,
  onPick,
  onReanchorSelection,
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
  tabID: string;
  tabLabel: string;
  repo: string | null;
  viewer: string;
  selectedPR: string | null;
  /** Every loaded PR before search and facet filters. */
  allPRs: ReadonlyMap<string, PR>;
  /** Linked groups over the full loaded set, before search and facet filters. */
  allGroups: DeckGroup[];
  onPick: (pr: PR) => void;
  onReanchorSelection: (pr: PR | null) => void;
  onRetry: () => void;
  onClearFilters: () => void;
  onOpenSearch: () => void;
  onToggleFilters: () => void;
  onCloseFilters: () => void;
  onClearSelection: () => void;
}) {
  const scrollEdges = useScrollEdges(listRef);
  const live = !isLoading && !query.isError && visibleCount > 0;

  // Collapse is local and session-only; the list remounts on tab/repo change.
  const [collapsed, setCollapsed] = useState<
    Partial<Record<DeckBucketID, boolean>>
  >({});
  const toggleBucket = useCallback((id: DeckBucketID) => {
    setCollapsed((current) => ({ ...current, [id]: !current[id] }));
  }, []);

  // Group expansion is keyed by membership, so a group that re-anchors after a
  // merge starts collapsed under its new key unless it holds the selection.
  const [groupExpanded, setGroupExpanded] = useState<
    Partial<Record<string, boolean>>
  >({});

  function groupOpen(group: DeckGroup): boolean {
    const override = groupExpanded[group.key];
    const hasSelectedChild =
      selectedPR !== null &&
      selectedPR !== prKey(group.anchor) &&
      group.allKeys.has(selectedPR);
    if (override === false && hasSelectedChild) return true;
    if (override !== undefined) return override;
    return hasSelectedChild;
  }

  const previousGroups = useRef<DeckGroup[]>([]);
  useEffect(() => {
    if (isLoading || query.isError || query.isPlaceholderData) return;
    const previous = previousGroups.current;
    const incompleteRepos = new Set(
      query.data?.incompleteRepos?.map(({ repo }) => repo.toLowerCase()),
    );
    const isIncomplete = (group: DeckGroup) =>
      incompleteRepos.has(group.anchor.repo.toLowerCase());
    previousGroups.current = [
      ...allGroups.filter((group) => !isIncomplete(group)),
      ...previous.filter(isIncomplete),
    ];
    if (!selectedPR) return;
    if (allPRs.has(selectedPR)) {
      const oldGroup = previous.find(
        (group) => prKey(group.anchor) === selectedPR,
      );
      const nextGroup = allGroups.find(
        (group) => prKey(group.anchor) === selectedPR,
      );
      if (
        !oldGroup ||
        isIncomplete(oldGroup) ||
        !nextGroup ||
        oldGroup.key === nextGroup.key
      )
        return;
      setGroupExpanded((current) => {
        if (current[oldGroup.key] !== true) return current;
        return { ...current, [nextGroup.key]: true };
      });
      return;
    }
    const oldGroup = previous.find((group) => group.allKeys.has(selectedPR));
    if (!oldGroup || isIncomplete(oldGroup)) return;
    const overlaps = (group: DeckGroup) =>
      [...group.allKeys].some((key) => oldGroup.allKeys.has(key));

    const visibleItems = deck.buckets
      .filter((bucket) => !collapsed[bucket.id])
      .flatMap((bucket) => bucket.items);
    const visibleGroup = visibleItems.find(
      (item) => item.kind === "group" && overlaps(item.group),
    );
    const visiblePeer = visibleItems.find(
      (item) => item.kind === "pr" && oldGroup.allKeys.has(prKey(item.pr)),
    );
    if (!visibleGroup && visiblePeer?.kind === "pr") {
      onReanchorSelection(visiblePeer.pr);
      return;
    }
    const nextGroup =
      visibleGroup?.kind === "group"
        ? visibleGroup.group
        : allGroups.find(overlaps);
    if (nextGroup) {
      setGroupExpanded((current) =>
        current[nextGroup.key]
          ? current
          : { ...current, [nextGroup.key]: true },
      );
      onReanchorSelection(nextGroup.anchor);
      return;
    }
    const survivor = oldGroup.members
      .map((member) => allPRs.get(prKey(member)))
      .find((pr) => pr !== undefined);
    onReanchorSelection(survivor ?? null);
  }, [
    deck,
    selectedPR,
    allPRs,
    allGroups,
    isLoading,
    query.isError,
    query.isPlaceholderData,
    query.data?.incompleteRepos,
    collapsed,
    onReanchorSelection,
  ]);

  const visibleRows: VisibleRow[] = [];
  const itemsByBucket = new Map<DeckBucketID, VisibleItem[]>();
  if (live) {
    for (const bucket of deck.buckets) {
      if (collapsed[bucket.id]) continue;
      const items: VisibleItem[] = [];
      for (const item of bucket.items) {
        if (item.kind === "pr") {
          const row: VisibleRow = {
            role: "pr",
            pr: item.pr,
            bucket: bucket.id,
          };
          visibleRows.push(row);
          items.push({ kind: "row", row });
          continue;
        }
        const group = item.group;
        const anchor: AnchorRow = {
          role: "anchor",
          pr: group.anchor,
          bucket: bucketFor(group.anchor, tabID, viewer),
          group,
          expanded: groupOpen(group),
        };
        visibleRows.push(anchor);
        const children: ChildRow[] = (
          anchor.expanded ? group.members.slice(1) : []
        ).map((member) => ({
          role: "child",
          pr: member,
          bucket: bucketFor(member, tabID, viewer),
          group,
        }));
        visibleRows.push(...children);
        items.push({ kind: "group", key: group.key, anchor, children });
      }
      itemsByBucket.set(bucket.id, items);
    }
  }

  const keys = visibleRows.map((row) => prKey(row.pr));
  const byKey = new Map(visibleRows.map((row) => [prKey(row.pr), row]));

  const currentGroupKeys = new Set<string>();
  for (const bucket of deck.buckets) {
    for (const item of bucket.items) {
      if (item.kind === "group") currentGroupKeys.add(item.group.key);
    }
  }

  function pruneGroupExpanded(
    current: Partial<Record<string, boolean>>,
  ): Partial<Record<string, boolean>> {
    return Object.fromEntries(
      Object.entries(current).filter(([key]) => currentGroupKeys.has(key)),
    );
  }

  function collapseGroup(group: DeckGroup) {
    setGroupExpanded((current) => ({
      ...pruneGroupExpanded(current),
      [group.key]: false,
    }));
    if (
      selectedPR &&
      selectedPR !== prKey(group.anchor) &&
      group.allKeys.has(selectedPR)
    ) {
      onReanchorSelection(group.anchor);
    }
  }

  function expandGroup(group: DeckGroup) {
    setGroupExpanded((current) => ({
      ...pruneGroupExpanded(current),
      [group.key]: true,
    }));
  }

  function toggleGroup(group: DeckGroup) {
    if (groupOpen(group)) collapseGroup(group);
    else expandGroup(group);
  }

  function selectCollapsedAnchor(group: DeckGroup) {
    expandGroup(group);
    onPick(group.anchor);
  }

  function handleRowClick(row: VisibleRow) {
    if (row.role === "anchor" && !row.expanded) {
      selectCollapsedAnchor(row.group);
      return;
    }
    onPick(row.pr);
  }

  const { cursorKey, handleKeyDown } = usePRListCursor({
    keys,
    selectedKey: selectedPR,
    scrollRef: listRef,
    optionID,
    onOpen: (key) => {
      const row = byKey.get(key);
      if (!row) return;
      if (row.role === "anchor" && !row.expanded) {
        selectCollapsedAnchor(row.group);
      } else {
        onPick(row.pr);
      }
    },
    canExpand: (key) => {
      const row = byKey.get(key);
      return row?.role === "anchor" && !row.expanded;
    },
    onExpand: (key) => {
      const row = byKey.get(key);
      if (row?.role === "anchor") expandGroup(row.group);
    },
    canCollapse: (key) => {
      const row = byKey.get(key);
      return row?.role === "anchor" && row.expanded;
    },
    onCollapse: (key) => {
      const row = byKey.get(key);
      if (row?.role === "anchor") collapseGroup(row.group);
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

  function renderRow(row: VisibleRow) {
    const key = prKey(row.pr);
    const group =
      row.role === "anchor"
        ? {
            count: row.group.members.length,
            expanded: row.expanded,
            onToggle: () => toggleGroup(row.group),
          }
        : undefined;
    const child = row.role === "child";
    if (row.bucket === "drafts") {
      return (
        <DraftRow
          key={key}
          pr={row.pr}
          optionId={optionID(key)}
          cursor={cursorKey === key}
          selected={selectedPR === key}
          tab={tabID}
          showRepo={repo === null}
          group={group}
          child={child}
          onPick={() => handleRowClick(row)}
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
        group={group}
        child={child}
        onClick={() => handleRowClick(row)}
      />
    );
  }

  return (
    <div
      ref={listRef}
      role={keys.length > 0 ? "grid" : "group"}
      aria-label={`${tabLabel} pull requests`}
      aria-activedescendant={
        keys.length > 0 && cursorKey ? optionID(cursorKey) : undefined
      }
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className={cx(
        "min-h-0 flex-1 overflow-y-auto outline-none",
        scrollEdgeClass(scrollEdges),
      )}
    >
      {isLoading && !query.isError ? (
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
        <>
          {deck.buckets.map((bucket) => {
            const isCollapsed = collapsed[bucket.id] === true;
            const items = itemsByBucket.get(bucket.id) ?? [];
            return (
              <section
                key={bucket.id}
                role={keys.length > 0 ? "rowgroup" : undefined}
                className="group/bucket px-2 pb-1"
              >
                <div role={keys.length > 0 ? "row" : undefined}>
                  <div role={keys.length > 0 ? "columnheader" : undefined}>
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleBucket(bucket.id)}
                      className="flex w-full items-center gap-2 border-line px-1 py-2 text-left group-not-first/bucket:border-t"
                    >
                      <MicroLabel className="text-fg-muted">
                        {bucket.label}
                      </MicroLabel>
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
                  <div className="flex flex-col">
                    {items.map((item) => {
                      if (item.kind === "group") {
                        const { anchor, children } = item;
                        const lastMember =
                          children[children.length - 1]?.pr ?? anchor.pr;
                        const lastDraft =
                          bucketFor(lastMember, tabID, viewer) === "drafts";
                        return (
                          <div
                            key={item.key}
                            className={cx(
                              "linked-group",
                              anchor.expanded && "linked-group-open",
                            )}
                            data-draft={
                              anchor.expanded && lastDraft ? "true" : undefined
                            }
                          >
                            {renderRow(anchor)}
                            {anchor.expanded ? (
                              <div
                                id={`${optionID(prKey(anchor.pr))}-members`}
                                className="linked-group-members"
                              >
                                {children.map(renderRow)}
                              </div>
                            ) : null}
                          </div>
                        );
                      }
                      return renderRow(item.row);
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
