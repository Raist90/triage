import { ChevronDown, Layers } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { PillToggle } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import type { PR } from "../../../lib/types";
import {
  bucketFor,
  deckOrder,
  prKey,
  withOwnerSummaries,
  type Deck,
} from "../deck";
import {
  optionID,
  standaloneEntry,
  type DeckEntry,
  type DeckRowEntry,
} from "../deckPresentation";
import { PRListBody } from "../PRListBody";
import { groupDeck } from "./groupDeck";
import { linkedComponents, type DeckGroup } from "./prLinks";

export function LinkedPRListBody({
  viewer,
  onReanchorSelection,
  ...props
}: ComponentProps<typeof PRListBody> & {
  viewer: string;
  onReanchorSelection: (pr: PR | null) => void;
}) {
  const {
    collapsed,
    deck: flatDeck,
    isLoading,
    query,
    selectedPR,
    tabID,
    visibleCount,
  } = props;
  const deck = useMemo(() => groupDeck(flatDeck), [flatDeck]);
  const allPRs = useMemo(
    () => new Map(query.data?.prs.map((pr) => [prKey(pr), pr])),
    [query.data],
  );
  const allGroups = useMemo(
    () =>
      visibleCount === (query.data?.prs.length ?? 0)
        ? deck.buckets.flatMap((bucket) =>
            bucket.items.flatMap((item) =>
              item.kind === "group" ? [item.group] : [],
            ),
          )
        : linkedComponents(
            deckOrder(
              withOwnerSummaries(
                query.data?.prs ?? [],
                query.data?.ownerSummaries,
              ),
              tabID,
              viewer,
            ),
          ),
    [deck, query.data, tabID, viewer, visibleCount],
  );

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
    if (isLoading || query.isError) return;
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
    query.data?.incompleteRepos,
    collapsed,
    onReanchorSelection,
  ]);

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

  const presentation: Deck<DeckEntry> = {
    buckets: deck.buckets.map((bucket) => ({
      ...bucket,
      items: bucket.items.map((item) => {
        if (item.kind === "pr") return standaloneEntry(item.pr, bucket.id);
        const { group } = item;
        const expanded = groupOpen(group);
        const anchorID = optionID(prKey(group.anchor));
        const anchor: DeckRowEntry = {
          pr: group.anchor,
          bucket: bucketFor(group.anchor, tabID, viewer),
          onOpen: expanded ? undefined : () => expandGroup(group),
          onExpand: expanded ? undefined : () => expandGroup(group),
          onCollapse: expanded ? () => collapseGroup(group) : undefined,
          accessory: (
            <PillToggle
              onClick={(event) => {
                event.stopPropagation();
                toggleGroup(group);
              }}
              aria-expanded={expanded}
              aria-controls={expanded ? `${anchorID}-members` : undefined}
              aria-label={`${group.members.length} linked pull requests, ${expanded ? "expanded" : "collapsed"}`}
              title={
                expanded
                  ? "Collapse linked pull requests"
                  : "Expand linked pull requests"
              }
            >
              <Layers className="size-3 text-accent" aria-hidden />
              <span>{group.members.length} linked</span>
              <ChevronDown
                className={cx(
                  "size-3 text-fg-muted transition-transform",
                  expanded && "rotate-180",
                )}
                aria-hidden
              />
            </PillToggle>
          ),
        };
        const children = expanded
          ? group.members.slice(1).map((pr) => ({
              pr,
              bucket: bucketFor(pr, tabID, viewer),
              className: "linked-frame-child pl-6",
            }))
          : [];

        return {
          key: group.key,
          rows: [anchor, ...children],
          render: (renderRow) => (
            <div
              className={
                expanded ? "linked-frame-expanded" : "linked-frame-collapsed"
              }
            >
              {renderRow(anchor)}
              {expanded ? (
                <div
                  id={`${anchorID}-members`}
                  className="linked-frame-members"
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

  return <PRListBody {...props} presentation={presentation} />;
}
