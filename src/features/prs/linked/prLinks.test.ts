import { describe, expect, test } from "bun:test";
import { makePR } from "../../../test/fixtures";
import type { DeckPR } from "../deck";
import { linkedComponents, precedenceOrder } from "./prLinks";

function linked(
  repo: string,
  number: number,
  overrides: Partial<DeckPR> = {},
): DeckPR {
  return {
    ...makePR({
      repo,
      number,
      author: "viewer",
      updatedAt: `2026-06-15T${String(number % 24).padStart(2, "0")}:00:00Z`,
    }),
    ownerSummary: { progress: { status: "current" } },
    ...overrides,
  };
}

describe("linkedComponents", () => {
  test("joins a same-repo branch child to its parent and orders the child first", () => {
    const parent = linked("acme/api", 2, {
      branch: "import-status",
      baseBranch: "main",
    });
    const child = linked("acme/api", 1, {
      branch: "import-status-ui",
      baseBranch: "import-status",
    });
    const groups = linkedComponents([child, parent]);
    expect(groups).toHaveLength(1);
    expect(groups[0].anchor).toBe(child);
    expect(groups[0].members).toEqual([child, parent]);
    expect(groups[0].key).toBe("acme/api#1|acme/api#2");
  });

  test("does not link across repos or identical branch names", () => {
    const api = linked("acme/api", 1, {
      branch: "import-status",
      baseBranch: "main",
    });
    const web = linked("acme/web", 2, {
      branch: "import-status-ui",
      baseBranch: "import-status",
    });
    const sameName = linked("acme/api", 3, {
      branch: "import-status",
      baseBranch: "import-status",
    });
    expect(linkedComponents([api, web, sameName])).toEqual([]);
  });

  test("joins a same-repo chain of three rows from branches alone", () => {
    const parent = linked("acme/api", 3, {
      branch: "feature-base",
      baseBranch: "main",
    });
    const middle = linked("acme/api", 2, {
      branch: "feature",
      baseBranch: "feature-base",
    });
    const child = linked("acme/api", 1, {
      branch: "feature-ui",
      baseBranch: "feature",
    });
    const groups = linkedComponents([child, parent, middle]);
    expect(groups).toHaveLength(1);
    expect(groups[0].anchor).toBe(child);
    expect(groups[0].members).toEqual([child, middle, parent]);
    expect(groups[0].allKeys).toEqual(
      new Set(["acme/api#1", "acme/api#2", "acme/api#3"]),
    );
  });

  test("prefers the higher PR number when sibling branches are equally eligible", () => {
    const parent = linked("acme/api", 100, {
      branch: "feature-base",
      baseBranch: "main",
    });
    const lowTip = linked("acme/api", 101, {
      branch: "feature-low",
      baseBranch: "feature-base",
    });
    const highTip = linked("acme/api", 102, {
      branch: "feature-high",
      baseBranch: "feature-base",
    });
    const groups = linkedComponents([lowTip, parent, highTip]);
    expect(groups).toHaveLength(1);
    expect(groups[0].anchor).toBe(highTip);
    expect(groups[0].members).toEqual([highTip, lowTip, parent]);
  });

  test("filters and missing parents split or omit groups", () => {
    const parent = linked("acme/api", 2, {
      branch: "import-status",
      baseBranch: "main",
    });
    const child = linked("acme/api", 1, {
      branch: "import-status-ui",
      baseBranch: "import-status",
    });
    expect(linkedComponents([child])).toEqual([]);
    expect(linkedComponents([child, parent])).toHaveLength(1);
    expect(
      linkedComponents([child, parent]).flatMap((group) => group.members),
    ).toEqual([child, parent]);
  });
});

describe("precedenceOrder", () => {
  test("orders a branch chain child before parent", () => {
    const parent = linked("acme/api", 3, {
      branch: "import-status",
      baseBranch: "main",
    });
    const middle = linked("acme/api", 2, {
      branch: "import-status-ui",
      baseBranch: "import-status",
    });
    const child = linked("acme/api", 1, {
      branch: "import-status-details",
      baseBranch: "import-status-ui",
    });
    const ordered = [parent, middle, child];
    expect(precedenceOrder([parent, middle, child], ordered)).toEqual([
      child,
      middle,
      parent,
    ]);
  });
});
