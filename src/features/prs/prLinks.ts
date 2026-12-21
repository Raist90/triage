import type { DeckGroup, DeckPR } from "./deck";

function keyOf(pr: Pick<DeckPR, "repo" | "number">): string {
  return `${pr.repo}#${pr.number}`;
}

function normKey(repo: string, number: number): string {
  return `${repo.toLowerCase()}#${number}`;
}

function normKeyOf(pr: Pick<DeckPR, "repo" | "number">): string {
  return normKey(pr.repo, pr.number);
}

/**
 * Connected components of the undirected link graph over the filtered rows.
 * Explicit dependency edges join two loaded open rows; in one repo a row's
 * baseBranch also joins the row whose branch it targets when the branch names
 * differ. Components of one row are omitted.
 */
export function linkedComponents(ordered: DeckPR[]): DeckGroup[] {
  const byKey = new Map<string, DeckPR>();
  for (const pr of ordered) byKey.set(normKeyOf(pr), pr);
  const adj = new Map<string, Set<string>>();
  for (const key of byKey.keys()) adj.set(key, new Set());
  function link(a: string, b: string) {
    if (a === b || !byKey.has(a) || !byKey.has(b)) return;
    adj.get(a)?.add(b);
    adj.get(b)?.add(a);
  }

  const branches = new Map<string, string[]>();
  for (const pr of ordered) {
    if (!pr.branch) continue;
    const branchKey = `${pr.repo.toLowerCase()}\u0000${pr.branch}`;
    const list = branches.get(branchKey);
    if (list) list.push(normKeyOf(pr));
    else branches.set(branchKey, [normKeyOf(pr)]);
  }

  for (const pr of ordered) {
    const key = normKeyOf(pr);
    for (const dependency of pr.dependencies ?? []) {
      const upstream = normKey(dependency.repo, dependency.number);
      if (upstream !== key) link(key, upstream);
    }
    if (!pr.baseBranch) continue;
    const parents =
      branches.get(`${pr.repo.toLowerCase()}\u0000${pr.baseBranch}`) ?? [];
    for (const parent of parents) {
      const parentPR = byKey.get(parent);
      if (parentPR && parentPR.branch !== pr.branch) link(key, parent);
    }
  }

  const seen = new Set<string>();
  const groups: DeckGroup[] = [];
  for (const pr of ordered) {
    const start = normKeyOf(pr);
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
      componentSet.has(normKeyOf(row)),
    );
    const anchor = membersInOrder[0];
    if (!anchor) continue;
    const mergeOrder = precedenceOrder(membersInOrder, ordered);
    const members = [
      anchor,
      ...mergeOrder.filter((row) => normKeyOf(row) !== normKeyOf(anchor)),
    ];
    const memberKeys = members.map((row) => keyOf(row)).sort();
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
  for (const pr of members) memberByKey.set(normKeyOf(pr), pr);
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

  const branchOwners = new Map<string, string[]>();
  for (const pr of members) {
    if (!pr.branch) continue;
    const branchKey = `${pr.repo.toLowerCase()}\u0000${pr.branch}`;
    const owners = branchOwners.get(branchKey);
    if (owners) owners.push(normKeyOf(pr));
    else branchOwners.set(branchKey, [normKeyOf(pr)]);
  }
  for (const pr of members) {
    const key = normKeyOf(pr);
    if (pr.baseBranch) {
      const parents =
        branchOwners.get(`${pr.repo.toLowerCase()}\u0000${pr.baseBranch}`) ??
        [];
      for (const parent of parents) {
        const parentPR = memberByKey.get(parent);
        if (parentPR && parentPR.branch !== pr.branch) before(key, parent);
      }
    }
    for (const dependency of pr.dependencies ?? []) {
      before(normKey(dependency.repo, dependency.number), key);
    }
  }

  const orderedKeys = ordered
    .map((pr) => normKeyOf(pr))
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
