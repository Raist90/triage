import { describe, expect, test } from "bun:test";
import { makeFile } from "../../../test/fixtures";
import { filterDiffEntries, selectDiffFiles } from "./diffSelection";

function review(band: "high" | "medium" | "low", score: number) {
  return { band, score };
}

describe("selectDiffFiles", () => {
  test("priority order puts high focus first and keeps patch order on ties", () => {
    const files = [
      makeFile({ path: "src/a.ts" }),
      makeFile({ path: "src/b.ts", review: review("high", 90) }),
      makeFile({ path: "src/c.ts", review: review("medium", 50) }),
    ];

    const selection = selectDiffFiles(files, {
      hiddenKinds: [],
      hideLowPriority: false,
      sort: "priority",
    });

    expect(selection.visible.map(({ file }) => file.path)).toEqual([
      "src/b.ts",
      "src/c.ts",
      "src/a.ts",
    ]);
    expect(selection.highCount).toBe(1);
  });

  test("path order restores patch order", () => {
    const files = [
      makeFile({ path: "src/a.ts" }),
      makeFile({ path: "src/b.ts", review: review("high", 90) }),
    ];

    const selection = selectDiffFiles(files, {
      hiddenKinds: [],
      hideLowPriority: false,
      sort: "path",
    });

    expect(selection.visible.map(({ file }) => file.path)).toEqual([
      "src/a.ts",
      "src/b.ts",
    ]);
  });

  test("hidden kinds leave the visible list", () => {
    const files = [
      makeFile({ path: "src/a.test.ts", kinds: ["test"] }),
      makeFile({ path: "src/a.ts" }),
    ];

    const selection = selectDiffFiles(files, {
      hiddenKinds: ["test"],
      hideLowPriority: false,
      sort: "priority",
    });

    expect(selection.kindCounts.test).toBe(1);
    expect(selection.kindFiltered.map(({ path }) => path)).toEqual([
      "src/a.ts",
    ]);
    expect(selection.visible.map(({ file }) => file.path)).toEqual([
      "src/a.ts",
    ]);
    expect(selection.hiddenByKind).toBe(1);
  });

  test("hideLowPriority removes low-band files and counts them", () => {
    const files = [
      makeFile({ path: "src/a.ts", review: review("low", 10) }),
      makeFile({ path: "src/b.ts", review: review("high", 90) }),
    ];

    const selection = selectDiffFiles(files, {
      hiddenKinds: [],
      hideLowPriority: true,
      sort: "priority",
    });

    expect(selection.lowCount).toBe(1);
    expect(selection.visible.map(({ file }) => file.path)).toEqual([
      "src/b.ts",
    ]);
  });
});

describe("filterDiffEntries", () => {
  test("matches paths case-insensitively and keeps the prepared order", () => {
    const entries = ["src/Alpha.ts", "src/beta.ts", "src/alphabet.md"].map(
      (path, index) => ({
        file: makeFile({ path }),
        index,
        key: `${path}:${index}`,
      }),
    );

    expect(filterDiffEntries(entries, " ALPHA ").map(({ key }) => key)).toEqual(
      ["src/Alpha.ts:0", "src/alphabet.md:2"],
    );
    expect(filterDiffEntries(entries, "")).toBe(entries);
    expect(filterDiffEntries(entries, "missing")).toEqual([]);
  });
});
