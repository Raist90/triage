import type { PR, PRListResponse, PRTabID } from "../../../lib/types";
import { deckOrder, prKey, withOwnerSummaries, type DeckPR } from "../deck";

function branchKey(repo: string, branch: string): string {
  return `${repo.toLowerCase()}\u0000${branch}`;
}

/** Direct same-repo branch targets in the order they appear in the deck. */
export function linkedTargets(ordered: DeckPR[]): Map<string, DeckPR[]> {
  const branches = new Map<string, DeckPR[]>();
  for (const pr of ordered) {
    if (pr.state !== "open" || !pr.branch || !pr.headRepo) continue;
    const key = branchKey(pr.headRepo, pr.branch);
    const owners = branches.get(key);
    if (owners) owners.push(pr);
    else branches.set(key, [pr]);
  }

  const targets = new Map<string, DeckPR[]>();
  for (const pr of ordered) {
    if (pr.state !== "open" || !pr.baseBranch) continue;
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

// Only a unique path from a known default branch has an unambiguous order.
export function linearStacks(prs: DeckPR[], targets: Map<string, DeckPR[]>) {
  const children = new Map<string, DeckPR[]>();
  for (const pr of prs) {
    if (pr.baseBranch === pr.defaultBranch) continue;
    for (const parent of targets.get(prKey(pr)) ?? []) {
      const key = prKey(parent);
      const list = children.get(key) ?? [];
      list.push(pr);
      children.set(key, list);
    }
  }
  const stacks = new Map<string, DeckPR[]>();
  for (const root of prs) {
    if (!root.defaultBranch || root.baseBranch !== root.defaultBranch) continue;
    const chain = [root];
    let next = children.get(prKey(root));
    while (next?.length === 1 && targets.get(prKey(next[0]))?.length === 1) {
      chain.push(next[0]);
      next = children.get(prKey(next[0]));
    }
    if (!next && chain.length > 1)
      for (const member of chain) stacks.set(prKey(member), chain);
  }
  return stacks;
}
