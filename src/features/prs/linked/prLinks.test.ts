import { describe, expect, test } from "bun:test";
import { makePR } from "../../../test/fixtures";
import { prKey } from "../deck";
import { linkedTargets } from "./prLinks";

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
