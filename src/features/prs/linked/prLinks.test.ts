import { describe, expect, test } from "bun:test";
import { makePR } from "../../../test/fixtures";
import { prKey } from "../deck";
import { linearStacks, linkedTargets } from "./prLinks";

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

  test("omits filtered, closed, and cross-repo targets and identical branch names", () => {
    expect(linkedTargets([child])).toEqual(new Map());
    expect(
      linkedTargets([
        child,
        { ...base, repo: "acme/web", headRepo: "acme/web" },
      ]),
    ).toEqual(new Map());
    expect(linkedTargets([child, { ...base, state: "closed" }])).toEqual(
      new Map(),
    );
    expect(linkedTargets([{ ...child, state: "closed" }, base])).toEqual(
      new Map(),
    );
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

  test("maps every member of a linear chain to the same base-first stack", () => {
    const stacks = stacksOf([tip, root, child]);
    const chain = [root, child, tip];
    expect(stacks.get(prKey(root))).toEqual(chain);
    expect(stacks.get(prKey(child))).toBe(stacks.get(prKey(root)));
    expect(stacks.get(prKey(tip))).toEqual(chain);
  });

  test("builds a two-member chain", () => {
    const stacks = stacksOf([child, root]);
    expect([...stacks.keys()].sort()).toEqual(
      [prKey(root), prKey(child)].sort(),
    );
    expect(stacks.get(prKey(root))).toEqual([root, child]);
  });

  test("leaves a lone root out of the stacks map", () => {
    expect(stacksOf([root])).toEqual(new Map());
  });

  test("produces no stack when a parent has multiple children", () => {
    const sibling = { ...child, number: 4, branch: "stack-sibling" };
    expect(stacksOf([root, child, sibling])).toEqual(new Map());
  });

  test("produces no stack when a child has multiple parents", () => {
    const other = {
      ...root,
      number: 5,
      branch: root.branch,
      updatedAt: "2026-06-15T10:00:00Z",
    };
    expect(stacksOf([root, other, child])).toEqual(new Map());
  });

  test("requires a root on a known default branch", () => {
    expect(stacksOf([{ ...root, defaultBranch: undefined }, child])).toEqual(
      new Map(),
    );
    expect(
      stacksOf([
        { ...root, baseBranch: "develop" },
        { ...child, baseBranch: "develop" },
      ]),
    ).toEqual(new Map());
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
    expect(stacks.get(prKey(upstreamRoot))).toEqual([upstreamRoot, forkChild]);
    expect(stacks.get(prKey(forkChild))).toBe(stacks.get(prKey(upstreamRoot)));
  });

  test("does not form a stack from duplicate entries", () => {
    expect(stacksOf([root, root, child])).toEqual(new Map());
  });
});
