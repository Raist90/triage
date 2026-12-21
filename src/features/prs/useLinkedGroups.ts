import { useEffect, useRef, useState } from "react";
import type { PR, PRListResponse } from "../../lib/types";
import { prKey, type Deck, type DeckBucketID, type DeckGroup } from "./deck";

type GroupExpansion = Partial<Record<string, boolean>>;

/**
 * Linked-group expansion state and selection recovery. Expansion overrides are
 * keyed by group membership, so a group that re-anchors starts collapsed under
 * its new key unless it holds the selection.
 */
export function useLinkedGroups({
  deck,
  selectedPR,
  allPRs,
  allGroups,
  isLoading,
  isError,
  isPlaceholderData,
  incompleteRepos,
  collapsed,
  onReanchorSelection,
}: {
  deck: Deck;
  selectedPR: string | null;
  allPRs: ReadonlyMap<string, PR>;
  allGroups: DeckGroup[];
  isLoading: boolean;
  isError: boolean;
  isPlaceholderData: boolean;
  incompleteRepos: PRListResponse["incompleteRepos"] | undefined;
  collapsed: Partial<Record<DeckBucketID, boolean>>;
  onReanchorSelection: (pr: PR | null) => void;
}) {
  const [groupExpanded, setGroupExpanded] = useState<GroupExpansion>({});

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
    if (isLoading || isError || isPlaceholderData) return;
    const previous = previousGroups.current;
    const incompleteRepoSet = new Set(
      incompleteRepos?.map(({ repo }) => repo.toLowerCase()),
    );
    const isIncomplete = (group: DeckGroup) =>
      incompleteRepoSet.has(group.anchor.repo.toLowerCase());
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
    isError,
    isPlaceholderData,
    incompleteRepos,
    collapsed,
    onReanchorSelection,
  ]);

  const currentGroupKeys = new Set<string>();
  for (const bucket of deck.buckets) {
    for (const item of bucket.items) {
      if (item.kind === "group") currentGroupKeys.add(item.group.key);
    }
  }

  function pruneGroupExpanded(current: GroupExpansion): GroupExpansion {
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

  return { groupOpen, collapseGroup, expandGroup, toggleGroup };
}
