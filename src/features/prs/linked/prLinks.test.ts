import { describe, expect, test } from "bun:test";
import { makePR } from "../../../test/fixtures";
import { prKey } from "../deck";
import { linearStacks, linkedTargets, listEntries } from "./prLinks";

const base = makePR({
  repo: "acme/api",
  number: 1,
  branch: "base",
  baseBranch: "main",
});
const child = makePR({
  repo: "Acme/API",
  number: 2,
  branch: "child",
  baseBranch: "base",
});
const tip = makePR({
  repo: "acme/api",
  number: 3,
  branch: "tip",
  baseBranch: "child",
});

describe("linkedTargets", () => {
  test("matches same-repo branches and records only direct targets in a chain", () => {
    expect(linkedTargets([tip, child, base])).toEqual(
      new Map([
        [prKey(tip), [child]],
        [prKey(child), [base]],
      ]),
    );
  });

  test("records the same target separately for each fork child", () => {
    const sibling = { ...tip, baseBranch: base.branch };
    expect(linkedTargets([child, base, sibling])).toEqual(
      new Map([
        [prKey(child), [base]],
        [prKey(sibling), [base]],
      ]),
    );
  });

  test("omits filtered and cross-repo targets and identical branch names", () => {
    expect(linkedTargets([child])).toEqual(new Map());
    expect(
      linkedTargets([
        child,
        { ...base, repo: "acme/web", headRepo: "acme/web" },
      ]),
    ).toEqual(new Map());
    const retained = [
      { ...child, state: "closed" },
      { ...base, state: "merged", defaultBranch: "main" },
    ];
    expect(linearStacks(retained, linkedTargets(retained))).toEqual([
      [retained[1], retained[0]],
    ]);
    expect(linkedTargets([{ ...child, branch: base.branch }, base])).toEqual(
      new Map(),
    );
  });

  test("matches the head repository and branch against the base", () => {
    const fork = { ...base, number: 4, headRepo: "contributor/api" };
    const unknown = { ...base, number: 5, headRepo: undefined };
    const forkChild = {
      ...child,
      branch: base.branch,
      headRepo: "contributor/api",
    };
    expect(
      linkedTargets([forkChild, fork, unknown, base]).get(prKey(child)),
    ).toEqual([base]);
    expect(linkedTargets([child, fork, unknown])).toEqual(new Map());
  });

  test("links a PR targeting a fork branch to its upstream PR", () => {
    const upstream = { ...base, headRepo: "contributor/api" };
    const forkChild = {
      ...child,
      repo: "contributor/api",
      headRepo: "contributor/api",
    };

    expect(linkedTargets([forkChild, upstream])).toEqual(
      new Map([[prKey(forkChild), [upstream]]]),
    );
  });

  test("returns every target on the branch in deck order", () => {
    const other = { ...base, number: 4 };
    expect(linkedTargets([other, child, base]).get(prKey(child))).toEqual([
      other,
      base,
    ]);
  });
});

describe("linearStacks", () => {
  const root = makePR({
    repo: "acme/api",
    number: 1,
    branch: "stack-base",
    baseBranch: "main",
    defaultBranch: "main",
  });
  const child = makePR({
    repo: "acme/api",
    number: 2,
    branch: "stack-child",
    baseBranch: "stack-base",
    defaultBranch: "main",
  });
  const tip = makePR({
    repo: "acme/api",
    number: 3,
    branch: "stack-tip",
    baseBranch: "stack-child",
    defaultBranch: "main",
  });

  function stacksOf(prs: Parameters<typeof linearStacks>[0]) {
    return linearStacks(prs, linkedTargets(prs));
  }

  test("orders paths base first and excludes lone roots", () => {
    expect(stacksOf([tip, root, child])).toEqual([[root, child, tip]]);
    expect(stacksOf([child, root])).toEqual([[root, child]]);
    expect(stacksOf([root])).toEqual([]);
  });

  test("resolves a full path for each tip before filtering", () => {
    const sibling = { ...tip, number: 4, branch: "stack-sibling" };
    expect(stacksOf([root, child, tip, sibling])).toEqual([
      [root, child, tip],
      [root, child, sibling],
    ]);
  });

  test("a shared update lifts the whole group and a tip filter keeps only its path", () => {
    const sibling = { ...child, number: 4, branch: "sibling" };
    const solo = {
      ...root,
      number: 5,
      branch: "solo",
      updatedAt: "2026-07-01T10:00:00Z",
    };
    const recent = { ...root, updatedAt: "2026-07-01T11:00:00Z" };
    const prs = [solo, recent, sibling, child, tip];
    const paths = stacksOf(prs);
    expect(listEntries(prs, paths).map((entry) => entry.members)).toEqual([
      [tip, child, sibling, recent],
      [solo],
    ]);
    expect(listEntries([tip], paths).map((entry) => entry.members)).toEqual([
      [tip, child, recent],
    ]);
  });

  test("sorts standalone PRs by update when a stack is visible", () => {
    const soloFirst = {
      ...root,
      number: 5,
      branch: "solo-first",
      updatedAt: "2026-07-01T10:00:00Z",
    };
    const soloLast = {
      ...root,
      number: 6,
      branch: "solo-last",
      updatedAt: "2026-07-01T13:00:00Z",
    };
    const recent = { ...root, updatedAt: "2026-07-01T11:00:00Z" };
    const prs = [soloFirst, recent, child, tip, soloLast];
    const paths = stacksOf(prs);
    expect(listEntries(prs, paths).map((entry) => entry.members)).toEqual([
      [soloLast],
      [tip, child, recent],
      [soloFirst],
    ]);
  });

  test("nested branches share both ancestors and keep longer paths first", () => {
    const sibling = { ...tip, number: 4, branch: "sibling" };
    const deep = { ...tip, number: 5, branch: "deep", baseBranch: tip.branch };
    const paths = stacksOf([root, child, sibling, tip, deep]);
    expect(listEntries([child], paths)[0].members).toEqual([
      deep,
      tip,
      sibling,
      child,
      root,
    ]);
    expect(listEntries([sibling], paths)[0].members).toEqual([
      sibling,
      child,
      root,
    ]);
  });

  test("produces no stack when a child has multiple parents", () => {
    const other = {
      ...root,
      number: 5,
      branch: root.branch,
      updatedAt: "2026-06-15T10:00:00Z",
    };
    expect(stacksOf([root, other, child])).toEqual([]);
  });

  test("an ambiguous tip does not erase the valid stack below it", () => {
    const alternate = { ...child, number: 8, baseBranch: "other" };
    expect(stacksOf([root, child, alternate, tip])).toEqual([[root, child]]);
  });

  test("requires a root on a known default branch", () => {
    expect(stacksOf([{ ...root, defaultBranch: undefined }, child])).toEqual(
      [],
    );
    expect(
      stacksOf([
        { ...root, baseBranch: "develop" },
        { ...child, baseBranch: "develop" },
      ]),
    ).toEqual([]);
  });

  test("keeps a cross-repo chain together", () => {
    const upstreamRoot = {
      ...root,
      headRepo: "contributor/api",
    };
    const forkChild = {
      ...child,
      repo: "contributor/api",
      headRepo: "contributor/api",
    };
    const stacks = stacksOf([upstreamRoot, forkChild]);
    expect(stacks).toEqual([[upstreamRoot, forkChild]]);
  });

  test("does not form a stack from duplicate entries", () => {
    expect(stacksOf([root, root, child])).toEqual([]);
  });
});
