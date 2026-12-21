import type { OwnerSummary, PR } from "../../lib/types";

export type DeckPR = PR & {
  ownerSummary?: OwnerSummary;
};

export type DeckGroup = {
  /** Sorted member keys joined, so identity follows membership. */
  key: string;
  anchor: DeckPR;
  /** Stack order, with children before their parents. */
  members: DeckPR[];
  allKeys: Set<string>;
};

export function prKey(pr: Pick<DeckPR, "repo" | "number">): string {
  return `${pr.repo}#${pr.number}`;
}

function normalizedKey(repo: string, number: number): string {
  return `${repo.toLowerCase()}#${number}`;
}

function normalizedKeyOf(pr: Pick<DeckPR, "repo" | "number">): string {
  return normalizedKey(pr.repo, pr.number);
}

function branchKey(repo: string, branch: string): string {
  return `${repo.toLowerCase()}\u0000${branch}`;
}

type LinkIndex = {
  byKey: Map<string, DeckPR>;
  branches: Map<string, string[]>;
};

type LinkEdge = { child: string; parent: string };

function buildIndex(prs: DeckPR[]): LinkIndex {
  const byKey = new Map<string, DeckPR>();
  for (const pr of prs) byKey.set(normalizedKeyOf(pr), pr);
  const branches = new Map<string, string[]>();
  for (const pr of prs) {
    if (!pr.branch) continue;
    const key = branchKey(pr.repo, pr.branch);
    const owners = branches.get(key);
    if (owners) owners.push(normalizedKeyOf(pr));
    else branches.set(key, [normalizedKeyOf(pr)]);
  }
  return { byKey, branches };
}

function branchEdges(prs: DeckPR[], index: LinkIndex): LinkEdge[] {
  const edges: LinkEdge[] = [];
  const seen = new Set<string>();
  for (const pr of prs) {
    const key = normalizedKeyOf(pr);
    if (!pr.baseBranch) continue;
    const parents = index.branches.get(branchKey(pr.repo, pr.baseBranch)) ?? [];
    for (const parent of parents) {
      const parentPR = index.byKey.get(parent);
      if (!parentPR || parentPR.branch === pr.branch) continue;
      const edgeKey = `${key}\u0000${parent}`;
      if (seen.has(edgeKey)) continue;
      seen.add(edgeKey);
      edges.push({ child: key, parent });
    }
  }
  return edges;
}

/**
 * Connected components of the undirected link graph over the filtered rows.
 * In one repo a row's baseBranch joins the row whose branch it targets when
 * the branch names differ. Components of one row are omitted.
 */
export function linkedComponents(ordered: DeckPR[]): DeckGroup[] {
  const index = buildIndex(ordered);
  const edges = branchEdges(ordered, index);
  const adj = new Map<string, Set<string>>();
  for (const key of index.byKey.keys()) adj.set(key, new Set());
  function link(a: string, b: string) {
    if (a === b || !index.byKey.has(a) || !index.byKey.has(b)) return;
    adj.get(a)?.add(b);
    adj.get(b)?.add(a);
  }

  for (const { child, parent } of edges) {
    link(child, parent);
  }

  const seen = new Set<string>();
  const groups: DeckGroup[] = [];
  for (const pr of ordered) {
    const start = normalizedKeyOf(pr);
    if (seen.has(start)) continue;
    const stack = [start];
    const component: string[] = [];
    while (stack.length > 0) {
      const key = stack.pop();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      component.push(key);
      for (const next of adj.get(key) ?? []) {
        if (!seen.has(next)) stack.push(next);
      }
    }
    if (component.length < 2) continue;
    const componentSet = new Set(component);
    const membersInOrder = ordered.filter((row) =>
      componentSet.has(normalizedKeyOf(row)),
    );
    const byNumber = membersInOrder.sort((a, b) => b.number - a.number);
    const members = precedenceOrder(byNumber);
    const anchor = members[0];
    if (!anchor) continue;
    const memberKeys = members.map((row) => prKey(row)).sort();
    groups.push({
      key: memberKeys.join("|"),
      anchor,
      members,
      allKeys: new Set(memberKeys),
    });
  }
  return groups;
}

/**
 * Best-effort merge order: a branch child (a PR whose baseBranch is another
 * row's branch in the same repo) comes before that parent. When several
 * members are ready at once, `preferred` order breaks the tie; remaining
 * members and cycles also keep `preferred` order. `preferred` defaults to
 * `members`.
 */
export function precedenceOrder(
  members: DeckPR[],
  preferred: DeckPR[] = members,
): DeckPR[] {
  const memberByKey = new Map<string, DeckPR>();
  for (const pr of members) memberByKey.set(normalizedKeyOf(pr), pr);
  const edges = new Map<string, Set<string>>();
  const indegree = new Map<string, number>();
  for (const key of memberByKey.keys()) {
    edges.set(key, new Set());
    indegree.set(key, 0);
  }
  function before(a: string, b: string) {
    if (a === b || !memberByKey.has(a) || !memberByKey.has(b)) return;
    const out = edges.get(a);
    if (!out || out.has(b)) return;
    out.add(b);
    indegree.set(b, (indegree.get(b) ?? 0) + 1);
  }

  const index = buildIndex(members);
  for (const { child, parent } of branchEdges(members, index)) {
    before(child, parent);
  }

  const orderedKeys = preferred
    .map((pr) => normalizedKeyOf(pr))
    .filter((key) => memberByKey.has(key));
  const rank = new Map(orderedKeys.map((key, index) => [key, index]));
  const remaining = new Map(
    orderedKeys.map((key) => [key, indegree.get(key) ?? 0]),
  );
  const ready = orderedKeys.filter((key) => (remaining.get(key) ?? 0) === 0);
  ready.sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
  const result: string[] = [];
  while (ready.length > 0) {
    const key = ready.shift();
    if (!key) break;
    result.push(key);
    for (const next of edges.get(key) ?? []) {
      remaining.set(next, (remaining.get(next) ?? 0) - 1);
      if (remaining.get(next) === 0) {
        ready.push(next);
        ready.sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
      }
    }
  }
  if (result.length !== orderedKeys.length) {
    for (const key of orderedKeys) {
      if (!result.includes(key)) result.push(key);
    }
  }
  return result
    .map((key) => memberByKey.get(key))
    .filter((pr): pr is DeckPR => pr !== undefined);
}
