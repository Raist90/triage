import { prKey, type DeckPR } from "../deck";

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
