import type { OwnerSummary, PR, PRListDependency } from "../../lib/types";

export type DeckPR = PR & {
  ownerSummary?: OwnerSummary;
  dependencies?: PRListDependency[];
};

export type DeckGroup = {
  /** Sorted member keys joined, so identity follows membership. */
  key: string;
  anchor: DeckPR;
  /** Anchor first, then merge order. */
  members: DeckPR[];
  allKeys: Set<string>;
};

export function prKey(pr: Pick<DeckPR, "repo" | "number">): string {
  return `${pr.repo}#${pr.number}`;
}

export function normalizedKey(repo: string, number: number): string {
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

type LinkEdges = {
  dependencies: { upstream: string; dependent: string }[];
  branches: LinkEdge[];
};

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

function unorderedPair(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

function linkEdges(prs: DeckPR[], index: LinkIndex): LinkEdges {
  const dependencies: LinkEdges["dependencies"] = [];
  const branches: LinkEdges["branches"] = [];
  const dependencyPairs = new Set<string>();
  const seenDependencies = new Set<string>();
  for (const pr of prs) {
    const key = normalizedKeyOf(pr);
    for (const dependency of pr.dependencies ?? []) {
      const upstream = normalizedKey(dependency.repo, dependency.number);
      if (upstream === key || !index.byKey.has(upstream)) continue;
      const edgeKey = `${upstream}\u0000${key}`;
      if (seenDependencies.has(edgeKey)) continue;
      seenDependencies.add(edgeKey);
      dependencies.push({ upstream, dependent: key });
      dependencyPairs.add(unorderedPair(upstream, key));
    }
  }

  const seenBranches = new Set<string>();
  for (const pr of prs) {
    const key = normalizedKeyOf(pr);
    if (!pr.baseBranch) continue;
    const parents = index.branches.get(branchKey(pr.repo, pr.baseBranch)) ?? [];
    for (const parent of parents) {
      const parentPR = index.byKey.get(parent);
      if (!parentPR || parentPR.branch === pr.branch) continue;
      // An explicit dependency already gives the direction between this pair.
      if (dependencyPairs.has(unorderedPair(key, parent))) continue;
      const edgeKey = `${key}\u0000${parent}`;
      if (seenBranches.has(edgeKey)) continue;
      seenBranches.add(edgeKey);
      branches.push({ child: key, parent });
    }
  }
  return { dependencies, branches };
}

/**
 * Connected components of the undirected link graph over the filtered rows.
 * Explicit dependency edges join two loaded open rows; in one repo a row's
 * baseBranch also joins the row whose branch it targets when the branch names
 * differ. Components of one row are omitted.
 */
export function linkedComponents(ordered: DeckPR[]): DeckGroup[] {
  const index = buildIndex(ordered);
  const edges = linkEdges(ordered, index);
  const adj = new Map<string, Set<string>>();
  for (const key of index.byKey.keys()) adj.set(key, new Set());
  function link(a: string, b: string) {
    if (a === b || !index.byKey.has(a) || !index.byKey.has(b)) return;
    adj.get(a)?.add(b);
    adj.get(b)?.add(a);
  }

  for (const { upstream, dependent } of edges.dependencies) {
    link(upstream, dependent);
  }
  for (const { child, parent } of edges.branches) {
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
    const anchor = membersInOrder[0];
    if (!anchor) continue;
    const mergeOrder = precedenceOrder(membersInOrder, ordered);
    const members = [
      anchor,
      ...mergeOrder.filter(
        (row) => normalizedKeyOf(row) !== normalizedKeyOf(anchor),
      ),
    ];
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
 * Best-effort merge order: an upstream explicit dependency comes before its
 * dependent, and a branch child (a PR whose baseBranch is another row's branch
 * in the same repo) comes before that parent. Remaining members and cycles keep
 * deck order.
 */
export function precedenceOrder(
  members: DeckPR[],
  ordered: DeckPR[],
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
  const links = linkEdges(members, index);
  for (const { child, parent } of links.branches) before(child, parent);
  for (const { upstream, dependent } of links.dependencies) {
    before(upstream, dependent);
  }

  const orderedKeys = ordered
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
