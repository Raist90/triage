import { describe, expect, test } from "bun:test";
import { makePR } from "../../test/fixtures";
import type { DeckPR } from "./deck";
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

  test("joins cross-repo explicit edges and transitive chains", () => {
    const a = linked("acme/api", 1, {
      dependencies: [{ repo: "acme/web", number: 2, state: "open" }],
    });
    const b = linked("acme/web", 2, {
      dependencies: [{ repo: "acme/worker", number: 3, state: "open" }],
    });
    const c = linked("acme/worker", 3);
    const groups = linkedComponents([a, b, c]);
    expect(groups).toHaveLength(1);
    expect(groups[0].anchor).toBe(a);
    expect(groups[0].members).toEqual([a, c, b]);
    expect(groups[0].allKeys).toEqual(
      new Set(["acme/api#1", "acme/web#2", "acme/worker#3"]),
    );
  });

  test("deduplicates repeated edges and survives cycles in deck order", () => {
    const a = linked("acme/api", 1, {
      dependencies: [
        { repo: "acme/web", number: 2, state: "open" },
        { repo: "ACME/WEB", number: 2, state: "open" },
      ],
    });
    const b = linked("acme/web", 2, {
      dependencies: [{ repo: "acme/api", number: 1, state: "open" }],
    });
    const groups = linkedComponents([a, b]);
    expect(groups).toHaveLength(1);
    expect(groups[0].members).toEqual([a, b]);
    expect(precedenceOrder([a, b], [a, b])).toEqual([a, b]);
  });

  test("filters and removed upstreams split or omit groups", () => {
    const a = linked("acme/api", 1, {
      dependencies: [
        { repo: "acme/web", number: 2, state: "open" },
        { repo: "acme/web", number: 99, state: "merged" },
      ],
    });
    expect(linkedComponents([a])).toEqual([]);
    const b = linked("acme/web", 2);
    expect(linkedComponents([a, b])).toHaveLength(1);
    expect(linkedComponents([a, b]).flatMap((g) => g.members)).toEqual([a, b]);
  });

  test("a self dependency adds no group and keeps order unchanged", () => {
    const a = linked("acme/api", 1, {
      dependencies: [{ repo: "acme/api", number: 1, state: "open" }],
    });
    const b = linked("acme/web", 2);
    expect(linkedComponents([a, b])).toEqual([]);
    expect(precedenceOrder([a, b], [a, b])).toEqual([a, b]);
  });
});

describe("precedenceOrder", () => {
  test("orders upstream before dependent and branch child before parent", () => {
    const apiParent = linked("acme/api", 2, {
      branch: "import-status",
      baseBranch: "main",
    });
    const apiChild = linked("acme/api", 1, {
      branch: "import-status-ui",
      baseBranch: "import-status",
    });
    const web = linked("acme/web", 4, {
      dependencies: [{ repo: "acme/api", number: 1, state: "open" }],
    });
    const ordered = [apiParent, apiChild, web];
    expect(precedenceOrder([apiParent, apiChild, web], ordered)).toEqual([
      apiChild,
      apiParent,
      web,
    ]);
  });

  test("an explicit dependency overrides a stacked branch edge between the same pair", () => {
    const parent = linked("acme/api", 2, {
      branch: "import-status",
      baseBranch: "main",
    });
    const child = linked("acme/api", 1, {
      branch: "import-status-ui",
      baseBranch: "import-status",
      dependencies: [{ repo: "acme/api", number: 2, state: "open" }],
    });
    expect(precedenceOrder([child, parent], [child, parent])).toEqual([
      parent,
      child,
    ]);
  });
});
