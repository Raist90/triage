import { describe, expect, test } from "bun:test";
import { makeFile, makeHunk, makeLine } from "../../../test/fixtures";
import {
  compareByFocus,
  estimateDiffBodyHeight,
  fileKinds,
  fileKey,
  findHunkIndex,
  focusBand,
  splitPath,
} from "./diffFile";

const twoHunks = [
  makeHunk({
    header: "@@ -1,2 +1,2 @@",
    oldStart: 1,
    oldCount: 2,
    newStart: 1,
    newCount: 2,
    lines: [
      makeLine({ kind: "context", oldNumber: 1, newNumber: 1, text: "a" }),
      makeLine({ kind: "add", newNumber: 2, text: "b" }),
    ],
  }),
  makeHunk({
    header: "@@ -10,2 +10,2 @@",
    oldStart: 10,
    oldCount: 2,
    newStart: 10,
    newCount: 2,
    lines: [
      makeLine({ kind: "context", oldNumber: 10, newNumber: 10, text: "c" }),
      makeLine({ kind: "add", newNumber: 11, text: "d" }),
    ],
  }),
];

describe("findHunkIndex", () => {
  const file = makeFile({ hunks: twoHunks });

  test("prefers the hunk that contains the line", () => {
    expect(findHunkIndex(file, 2)).toBe(0);
    expect(findHunkIndex(file, 11)).toBe(1);
  });

  test("follows the new side when an earlier hunk deletes the line", () => {
    // The head adds new line 5 later in the file, but an earlier hunk deletes
    // old line 5. The side is new for the whole file, so the deletion must not
    // claim the jump: that is the hunk the finding renders in.
    const deletion = makeHunk({
      oldStart: 5,
      oldCount: 1,
      newStart: 4,
      newCount: 0,
      lines: [makeLine({ kind: "del", oldNumber: 5, text: "gone" })],
    });
    const addition = makeHunk({
      oldStart: 6,
      oldCount: 1,
      newStart: 5,
      newCount: 1,
      lines: [makeLine({ kind: "add", newNumber: 5, text: "added" })],
    });
    expect(findHunkIndex(makeFile({ hunks: [deletion, addition] }), 5)).toBe(1);
  });

  test("falls back to the nearest hunk", () => {
    expect(findHunkIndex(file, 7)).toBe(1);
    expect(findHunkIndex(file, 1)).toBe(0);
  });

  test("has no answer without a line or a hunk", () => {
    expect(findHunkIndex(file, undefined)).toBeUndefined();
    expect(findHunkIndex(file, 0)).toBeUndefined();
    expect(findHunkIndex(makeFile({ hunks: [] }), 2)).toBeUndefined();
  });
});

describe("file classification", () => {
  test("keeps file kinds in display order and drops unknown values", () => {
    const file = makeFile({ kinds: ["generated", "bogus", "test"] });
    expect(fileKinds(file)).toEqual(["test", "generated"]);
  });

  test("derives focus order from the server review", () => {
    const high = makeFile({
      review: {
        band: "high",
        score: 80,
      },
    });
    const low = makeFile({ path: "src/b.ts" });
    expect(compareByFocus(high, low)).toBeLessThan(0);
    expect(focusBand(high)).toBe("high");
    expect(focusBand(low)).toBe("low");
  });

  test("estimates a body from fixed row metrics so placeholders match", () => {
    const file = makeFile({ hunks: twoHunks });
    // 1px border + two hunks of one 28px header and two 20px lines each.
    expect(estimateDiffBodyHeight(file)).toBe(137);
    // A path step renders only the hunks it owns.
    expect(estimateDiffBodyHeight(file, [1])).toBe(69);
    expect(estimateDiffBodyHeight(makeFile({ binary: true }))).toBe(33);
  });
  test("splits a path into directory and basename", () => {
    expect(splitPath("src/features/app.ts")).toEqual({
      dir: "src/features/",
      name: "app.ts",
    });
    expect(splitPath("app.ts")).toEqual({ dir: "", name: "app.ts" });
    expect(fileKey(makeFile({ path: "a.ts" }), 3)).toBe("a.ts:3");
  });
});
