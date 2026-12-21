import type { UseQueryResult } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useState,
  type MouseEvent,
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

type PRListBodyProps = {
  query: UseQueryResult<PRListResponse, Error>;
  /** Focus and scroll container; also the listbox while rows exist. */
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
  onPick: (pr: PR) => void;
  onRetry: () => void;
  onClearFilters: () => void;
  onOpenSearch: () => void;
  onToggleFilters: () => void;
  onCloseFilters: () => void;
  onClearSelection: () => void;
};

type VisibleRow = {
  pr: DeckPR;
  /** The row's own bucket, used for dimming and the severity rail. */
  bucket: DeckBucketID;
  group?: DeckGroup;
  role?: "anchor" | "child";
  collapsed?: boolean;
  expanded?: boolean;
};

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
  onPick,
  onRetry,
  onClearFilters,
  onOpenSearch,
  onToggleFilters,
  onCloseFilters,
  onClearSelection,
}: PRListBodyProps) {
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
    if (override !== undefined) return override;
    if (!selectedPR) return false;
    return selectedPR !== prKey(group.anchor) && group.allKeys.has(selectedPR);
  }

  const visibleRows: VisibleRow[] = [];
  if (live) {
    for (const bucket of deck.buckets) {
      if (collapsed[bucket.id]) continue;
      for (const item of bucket.items) {
        if (item.kind === "pr") {
          visibleRows.push({ pr: item.pr, bucket: bucket.id });
          continue;
        }
        const group = item.group;
        if (!groupOpen(group)) {
          visibleRows.push({
            pr: group.anchor,
            bucket: bucket.id,
            group,
            role: "anchor",
            collapsed: true,
            expanded: false,
          });
          continue;
        }
        visibleRows.push({
          pr: group.anchor,
          bucket: bucket.id,
          group,
          role: "anchor",
          expanded: true,
        });
        for (const member of group.members.slice(1)) {
          visibleRows.push({
            pr: member,
            bucket: bucketFor(member, tabID, viewer),
            group,
            role: "child",
            expanded: true,
          });
        }
      }
    }
  }

  const keys = visibleRows.map((row) => prKey(row.pr));
  const byKey = new Map(visibleRows.map((row) => [prKey(row.pr), row]));

  function collapseGroup(group: DeckGroup) {
    setGroupExpanded((current) => ({ ...current, [group.key]: false }));
    if (
      selectedPR &&
      selectedPR !== prKey(group.anchor) &&
      group.allKeys.has(selectedPR)
    ) {
      onPick(group.anchor);
    }
  }

  function expandGroup(group: DeckGroup) {
    setGroupExpanded((current) => ({ ...current, [group.key]: true }));
  }

  function toggleGroup(group: DeckGroup) {
    if (groupOpen(group)) collapseGroup(group);
    else expandGroup(group);
  }

  function selectCollapsedAnchor(group: DeckGroup) {
    expandGroup(group);
    onPick(group.anchor);
  }

  function handleRowClick(row: VisibleRow, event: MouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (target instanceof Element && target.closest("[data-linked-toggle]")) {
      if (row.group) toggleGroup(row.group);
      return;
    }
    if (row.group && row.role === "anchor" && row.collapsed) {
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
      if (row.group && row.role === "anchor" && row.collapsed) {
        selectCollapsedAnchor(row.group);
      } else {
        onPick(row.pr);
      }
    },
    canExpand: (key) => {
      const row = byKey.get(key);
      return Boolean(row?.group && row.role === "anchor" && row.collapsed);
    },
    onExpand: (key) => {
      const row = byKey.get(key);
      if (row?.group) expandGroup(row.group);
    },
    canCollapse: (key) => {
      const row = byKey.get(key);
      return Boolean(row?.group && row.role === "anchor" && row.expanded);
    },
    onCollapse: (key) => {
      const row = byKey.get(key);
      if (row?.group) collapseGroup(row.group);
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

  return (
    <div
      ref={listRef}
      role={keys.length > 0 ? "listbox" : "group"}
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
            return (
              <section
                key={bucket.id}
                className="px-2 pb-1 [&:not(:first-child)>button]:border-t"
              >
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleBucket(bucket.id)}
                  className="flex w-full items-center gap-2 border-line px-1 py-2 text-left"
                >
                  <MicroLabel className="text-fg-muted">
                    {bucket.label}
                  </MicroLabel>
                  <span className="inline-flex h-3.5 items-center rounded-[3px] bg-fg/5 px-1 font-mono text-micro text-fg-faint tabular-nums">
                    {bucket.items.length}
                  </span>
                  <ChevronDown
                    className={cx(
                      "ml-auto size-3.5 text-fg-faint transition-transform",
                      isCollapsed && "-rotate-90",
                    )}
                    aria-hidden
                  />
                </button>

                {isCollapsed ? null : (
                  <div className="flex flex-col">
                    {bucket.items.map((item) => {
                      if (item.kind === "pr") {
                        const pr = item.pr;
                        return bucket.id === "drafts" ? (
                          <DraftRow
                            key={prKey(pr)}
                            pr={pr}
                            optionId={optionID(prKey(pr))}
                            cursor={cursorKey === prKey(pr)}
                            selected={selectedPR === prKey(pr)}
                            tab={tabID}
                            showRepo={repo === null}
                            onPick={() => onPick(pr)}
                          />
                        ) : (
                          <DeckRow
                            key={prKey(pr)}
                            pr={pr}
                            optionId={optionID(prKey(pr))}
                            cursor={cursorKey === prKey(pr)}
                            selected={selectedPR === prKey(pr)}
                            tab={tabID}
                            bucket={bucket.id}
                            showRepo={repo === null}
                            onClick={(event) =>
                              handleRowClick(
                                {
                                  pr,
                                  bucket: bucket.id,
                                },
                                event,
                              )
                            }
                          />
                        );
                      }

                      const group = item.group;
                      const open = groupOpen(group);
                      const anchor = group.anchor;
                      if (!open) {
                        return (
                          <div
                            key={group.key}
                            className="linked-frame-collapsed"
                          >
                            <DeckRow
                              pr={anchor}
                              optionId={optionID(prKey(anchor))}
                              cursor={cursorKey === prKey(anchor)}
                              selected={selectedPR === prKey(anchor)}
                              tab={tabID}
                              bucket={bucket.id}
                              showRepo={repo === null}
                              group={{
                                key: group.key,
                                count: group.members.length,
                                expanded: false,
                              }}
                              collapsedAnchor
                              onClick={(event) =>
                                handleRowClick(
                                  {
                                    pr: anchor,
                                    bucket: bucket.id,
                                    group,
                                    role: "anchor",
                                    collapsed: true,
                                    expanded: false,
                                  },
                                  event,
                                )
                              }
                            />
                          </div>
                        );
                      }

                      return (
                        <div key={group.key} className="linked-frame-expanded">
                          <DeckRow
                            pr={anchor}
                            optionId={optionID(prKey(anchor))}
                            cursor={cursorKey === prKey(anchor)}
                            selected={selectedPR === prKey(anchor)}
                            tab={tabID}
                            bucket={bucket.id}
                            showRepo={repo === null}
                            group={{
                              key: group.key,
                              count: group.members.length,
                              expanded: true,
                            }}
                            onClick={(event) =>
                              handleRowClick(
                                {
                                  pr: anchor,
                                  bucket: bucket.id,
                                  group,
                                  role: "anchor",
                                  expanded: true,
                                },
                                event,
                              )
                            }
                          />
                          <div className="linked-frame-members">
                            {group.members.slice(1).map((member) => {
                              const memberBucket = bucketFor(
                                member,
                                tabID,
                                viewer,
                              );
                              return (
                                <DeckRow
                                  key={prKey(member)}
                                  pr={member}
                                  optionId={optionID(prKey(member))}
                                  cursor={cursorKey === prKey(member)}
                                  selected={selectedPR === prKey(member)}
                                  tab={tabID}
                                  bucket={memberBucket}
                                  showRepo={repo === null}
                                  child
                                  onClick={(event) =>
                                    handleRowClick(
                                      {
                                        pr: member,
                                        bucket: memberBucket,
                                        group,
                                        role: "child",
                                        expanded: true,
                                      },
                                      event,
                                    )
                                  }
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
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
