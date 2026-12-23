import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "../../../lib/cx";
import type { PR, PRListResponse, PRTabID } from "../../../lib/types";
import {
  bucketFor,
  deckOrder,
  prKey,
  withOwnerSummaries,
  type Deck,
  type DeckBucketID,
} from "../deck";
import {
  optionID,
  standaloneEntry,
  type DeckEntry,
  type DeckRowEntry,
} from "../deckPresentation";
import { GroupToggle } from "../GroupToggle";
import { groupDeck } from "./groupDeck";
import { linkedComponents, type DeckGroup } from "./prLinks";

export function useLinkedDeckPresentation({
  enabled,
  flatDeck,
  data,
  canReanchor,
  visibleCount,
  tabID,
  viewer,
  selectedPR,
  collapsed,
  onReanchorSelection,
}: {
  enabled: boolean;
  flatDeck: Deck;
  data: PRListResponse | undefined;
  canReanchor: boolean;
  visibleCount: number;
  tabID: PRTabID;
  viewer: string;
  selectedPR: string | null;
  collapsed: Partial<Record<DeckBucketID, boolean>>;
  onReanchorSelection: (pr: PR | null) => void;
}): Deck<DeckEntry> | null {
  const deck = useMemo(
    () => (enabled ? groupDeck(flatDeck) : null),
    [enabled, flatDeck],
  );
  const allPRs = useMemo(
    () => new Map(enabled ? data?.prs.map((pr) => [prKey(pr), pr]) : undefined),
    [enabled, data],
  );
  const allGroups = useMemo(() => {
    if (!deck) return [];
    return visibleCount === (data?.prs.length ?? 0)
      ? deck.buckets.flatMap((bucket) =>
          bucket.items.flatMap((item) =>
            item.kind === "group" ? [item.group] : [],
          ),
        )
      : linkedComponents(
          deckOrder(
            withOwnerSummaries(data?.prs ?? [], data?.ownerSummaries),
            tabID,
            viewer,
          ),
        );
  }, [deck, data, tabID, viewer, visibleCount]);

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
    if (!deck || !canReanchor) return;
    const previous = previousGroups.current;
    const incompleteRepos = new Set(
      data?.incompleteRepos?.map(({ repo }) => repo.toLowerCase()),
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
    canReanchor,
    data?.incompleteRepos,
    collapsed,
    onReanchorSelection,
  ]);

  if (!deck) return null;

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

  return {
    buckets: deck.buckets.map((bucket) => ({
      ...bucket,
      items: bucket.items.map((item) => {
        if (item.kind === "pr") return standaloneEntry(item.pr, bucket.id);
        const { group } = item;
        const expanded = groupOpen(group);
        const anchorID = optionID(prKey(group.anchor));
        const anchorBucket = bucketFor(group.anchor, tabID, viewer);
        const anchor: DeckRowEntry = {
          pr: group.anchor,
          bucket: anchorBucket,
          useDraftRow: anchorBucket === "drafts",
          onOpen: expanded ? undefined : () => expandGroup(group),
          onExpand: expanded ? undefined : () => expandGroup(group),
          onCollapse: expanded ? () => collapseGroup(group) : undefined,
          accessory: (
            <GroupToggle
              optionId={anchorID}
              count={group.members.length}
              expanded={expanded}
              onToggle={() => toggleGroup(group)}
            />
          ),
        };
        const children = expanded
          ? group.members.slice(1).map((pr) => {
              const bucket = bucketFor(pr, tabID, viewer);
              return { pr, bucket, useDraftRow: bucket === "drafts" };
            })
          : [];

        const lastMember = children[children.length - 1] ?? anchor;
        return {
          key: group.key,
          rows: [anchor, ...children],
          render: (renderRow) => (
            <div
              className={cx("linked-group", expanded && "linked-group-open")}
              data-draft={
                expanded && lastMember.useDraftRow ? "true" : undefined
              }
            >
              {renderRow(anchor)}
              {expanded ? (
                <div
                  id={`${anchorID}-members`}
                  className="linked-group-members"
                >
                  {children.map(renderRow)}
                </div>
              ) : null}
            </div>
          ),
        };
      }),
    })),
  };
}
