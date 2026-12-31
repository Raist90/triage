import type { PR, PRListResponse, PRTabID } from "../../../lib/types";
import { deckOrder, prKey, withOwnerSummaries, type DeckPR } from "../deck";

function branchKey(repo: string, branch: string): string {
  return `${repo.toLowerCase()}\u0000${branch}`;
}

/** Direct same-repo branch targets in the order they appear in the deck. */
export function linkedTargets(ordered: DeckPR[]): Map<string, DeckPR[]> {
  const branches = new Map<string, DeckPR[]>();
  for (const pr of ordered) {
    if (!pr.branch || !pr.headRepo) continue;
    const key = branchKey(pr.headRepo, pr.branch);
    const owners = branches.get(key);
    if (owners) owners.push(pr);
    else branches.set(key, [pr]);
  }

  const targets = new Map<string, DeckPR[]>();
  for (const pr of ordered) {
    if (!pr.baseBranch) continue;
    const target = branchKey(pr.repo, pr.baseBranch);
    if (pr.headRepo && target === branchKey(pr.headRepo, pr.branch)) continue;
    const key = prKey(pr);
    const parents = branches
      .get(target)
      ?.filter((parent) => prKey(parent) !== key);
    if (parents?.length) targets.set(key, parents);
  }
  return targets;
}

/** Linked targets follow the live order; placeholder rows are stale for the tab. */
export function linkedOrder(
  prs: PR[],
  ownerSummaries: PRListResponse["ownerSummaries"],
  tabID: PRTabID,
  viewer: string,
  isPlaceholderData: boolean,
): DeckPR[] {
  if (isPlaceholderData) return [];
  return deckOrder(withOwnerSummaries(prs, ownerSummaries), tabID, viewer);
}

// Follow unique parents from a known default branch. Each tip owns a path.
export function linearStacks(prs: DeckPR[], targets: Map<string, DeckPR[]>) {
  const children = new Map<string, DeckPR[]>();
  for (const pr of prs) {
    if (pr.baseBranch === pr.defaultBranch) continue;
    const parents = targets.get(prKey(pr));
    if (parents?.length !== 1) continue;
    const key = prKey(parents[0]);
    const list = children.get(key) ?? [];
    list.push(pr);
    children.set(key, list);
  }
  const stacks: DeckPR[][] = [];
  function visit(pr: DeckPR, path: DeckPR[]) {
    const next = children.get(prKey(pr));
    path.push(pr);
    if (!next && path.length > 1) stacks.push([...path]);
    for (const child of next ?? []) {
      visit(child, path);
    }
    path.pop();
  }
  for (const root of prs) {
    if (root.defaultBranch && root.baseBranch === root.defaultBranch)
      visit(root, []);
  }
  return stacks;
}

export type ListEntry = {
  baseRepo: string;
  members: DeckPR[];
  updatedAt: string;
};

// Paths sharing a PR at this depth share one row.
function branchesAt(paths: DeckPR[][], index: number) {
  const branches = new Map<string, DeckPR[][]>();
  for (const path of paths) {
    const key = prKey(path[index]);
    const branch = branches.get(key) ?? [];
    branch.push(path);
    branches.set(key, branch);
  }
  return branches;
}

export function listEntries(
  matches: DeckPR[],
  stacks: DeckPR[][],
): ListEntry[] {
  const matching = new Set(matches.map(prKey));
  const visible = stacks.filter((path) =>
    path.some((pr) => matching.has(prKey(pr))),
  );
  const entries: ListEntry[] = [];
  for (const paths of branchesAt(visible, 0).values()) {
    paths.sort((a, b) => b.length - a.length);
    const members: ListEntry["members"] = [];
    let updatedAt = "";
    function visit(branch: DeckPR[][], index: number) {
      const longest = branch[0];
      if (index + 1 < longest.length) {
        for (const child of branchesAt(branch, index + 1).values())
          visit(child, index + 1);
      }
      const pr = longest[index];
      matching.delete(prKey(pr));
      if (pr.updatedAt > updatedAt) updatedAt = pr.updatedAt;
      members.push(pr);
    }
    visit(paths, 0);
    entries.push({ baseRepo: paths[0][0].repo, members, updatedAt });
  }
  for (const pr of matches) {
    if (matching.has(prKey(pr)))
      entries.push({
        baseRepo: pr.repo,
        members: [pr],
        updatedAt: pr.updatedAt,
      });
  }
  if (visible.length)
    entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return entries;
}

export type DeckPaths = {
  targets: Map<string, DeckPR[]>;
  stacks: DeckPR[][];
  entries: ListEntry[];
};

/**
 * Linked targets, linear stacks and list entries for an ordered deck. Stacks
 * and targets come from every ordered row so filtered members stay in their
 * groups; entries come from the rows matching the current filters. An
 * incomplete repository load withholds stacks so partial stacks do not render.
 */
export function deckPaths(
  linked: DeckPR[],
  matches: DeckPR[],
  incomplete: boolean,
  showLinks = true,
): DeckPaths {
  if (!showLinks)
    return {
      targets: new Map(),
      stacks: [],
      entries: listEntries(matches, []),
    };
  const targets = linkedTargets(linked);
  const stacks = incomplete ? [] : linearStacks(linked, targets);
  return { targets, stacks, entries: listEntries(matches, stacks) };
}
