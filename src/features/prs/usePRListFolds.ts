import { startTransition, useEffect, useMemo, useState } from "react";
import type { PRFilters } from "../../stores/ui";
import { prKey, type DeckPR } from "./deck";
import type { ListEntry } from "./linked/prLinks";

const EMPTY = new Set<string>();

function pruneCollapsed(
  repos: Set<string>,
  previousVisible: Set<string>,
  currentVisible: Set<string>,
) {
  return new Set(
    [...repos].filter(
      (repo) => !previousVisible.has(repo) || !currentVisible.has(repo),
    ),
  );
}

function sameRepos(a: Set<string>, b: Set<string>) {
  if (a.size !== b.size) return false;
  for (const repo of a) {
    if (!b.has(repo)) return false;
  }
  return true;
}

/**
 * Repository collapse, stack folding and the four-PR expansion threshold for
 * the visible list. Filter changes expand collapsed repositories that remain
 * visible or reset stack folds; selection changes reset stack folds.
 */
export function usePRListFolds({
  entries,
  grouped,
  live,
  filtered,
  filters,
  selectedPR,
  choices,
}: {
  entries: ListEntry[];
  grouped: boolean;
  live: boolean;
  filtered: boolean;
  filters: PRFilters;
  selectedPR: string | null;
  choices: Record<string, boolean>;
}) {
  const groups = useMemo(() => {
    const byRepo = new Map<string, ListEntry[]>();
    if (grouped) {
      for (const entry of entries) {
        const group = byRepo.get(entry.baseRepo);
        if (group) group.push(entry);
        else byRepo.set(entry.baseRepo, [entry]);
      }
    }
    return byRepo;
  }, [entries, grouped]);

  const visibleRepos = useMemo(() => new Set(groups.keys()), [groups]);
  const [collapsed, setCollapsed] = useState({
    filters,
    repos: new Set<string>(),
    visible: new Set<string>(),
  });
  // Filter changes expand collapsed repos that stay visible, while a repo
  // hidden by a filter keeps its collapse until the user toggles it again.
  const collapsedRepos =
    collapsed.filters === filters
      ? collapsed.repos
      : pruneCollapsed(collapsed.repos, collapsed.visible, visibleRepos);
  useEffect(() => {
    if (collapsed.filters !== filters) {
      const repos = pruneCollapsed(
        collapsed.repos,
        collapsed.visible,
        visibleRepos,
      );
      startTransition(() =>
        setCollapsed((previous) =>
          previous.filters === filters
            ? previous
            : { filters, repos, visible: visibleRepos },
        ),
      );
      return;
    }
    if (sameRepos(collapsed.visible, visibleRepos)) return;
    startTransition(() =>
      setCollapsed((previous) =>
        previous.filters === filters &&
        !sameRepos(previous.visible, visibleRepos)
          ? { ...previous, visible: visibleRepos }
          : previous,
      ),
    );
  }, [collapsed, filters, visibleRepos]);
  function toggleCollapsed(repo: string) {
    const repos = new Set(collapsedRepos);
    if (repos.has(repo)) repos.delete(repo);
    else repos.add(repo);
    setCollapsed({ filters, repos, visible: visibleRepos });
  }

  // Search and linked navigation reveal a path without overwriting session choices.
  const [folds, setFolds] = useState({
    filters,
    selectedPR,
    bases: new Set<string>(),
  });
  const foldedBases =
    folds.filters === filters && folds.selectedPR === selectedPR
      ? folds.bases
      : EMPTY;
  function setFold(base: string, expanded: boolean) {
    const bases = new Set(foldedBases);
    if (expanded) bases.delete(base);
    else bases.add(base);
    setFolds({ filters, selectedPR, bases });
  }

  // Keep a stack open if a background refresh takes it past four members.
  const [small, setSmall] = useState(new Set<string>());
  const newlySmall: string[] = [];

  const visibleEntries = !live
    ? []
    : grouped
      ? [...groups].flatMap(([repo, items]) =>
          collapsedRepos.has(repo) ? [] : items,
        )
      : entries;

  const byKey = new Map<string, DeckPR>();
  const stackByRow = new Map<string, ListEntry>();
  const open = new Set<ListEntry>();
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
        ? !foldedBases.has(base)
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

  const newSmall = newlySmall.join("\u0000");
  useEffect(() => {
    if (!newSmall) return;
    const bases = newSmall.split("\u0000");
    startTransition(() =>
      setSmall((previous) => new Set([...previous, ...bases])),
    );
  }, [newSmall]);

  return {
    groups,
    collapsed: collapsedRepos,
    toggleCollapsed,
    byKey,
    stackByRow,
    open,
    setFold,
  };
}
