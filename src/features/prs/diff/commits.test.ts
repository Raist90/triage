import { describe, expect, test } from "bun:test";
import {
  makeCommit,
  makeCommitsController,
  makeFile,
} from "../../../test/fixtures";
import { selectCommitPaneStatus, selectCommitView } from "./commits";

describe("selectCommitView", () => {
  test("maps the commit diff files and resolves the active commit", () => {
    const a = makeCommit({ sha: "a".repeat(40), title: "First" });
    const b = makeCommit({ sha: "b".repeat(40), title: "Second" });
    const view = selectCommitView({
      commits: [a, b],
      files: [makeFile({ path: "src/a.ts" }), makeFile({ path: "src/b.ts" })],
      activeSHA: b.sha,
    });

    expect(view.entries.map((entry) => entry.key)).toEqual([
      "src/a.ts:0",
      "src/b.ts:1",
    ]);
    expect(view.activeIndex).toBe(1);
    expect(view.activeCommit).toEqual(b);
    expect(view.total).toBe(2);
    expect(view.ids).toEqual([a.sha, b.sha]);
  });

  test("reports no active commit when the SHA is missing", () => {
    const commit = makeCommit({ sha: "a".repeat(40) });
    const view = selectCommitView({
      commits: [commit],
      files: [],
      activeSHA: null,
    });

    expect(view.activeIndex).toBe(-1);
    expect(view.activeCommit).toBeUndefined();
    expect(view.entries).toEqual([]);
  });

  test("changes the signature when the active commit or files change", () => {
    const a = makeCommit({ sha: "a".repeat(40) });
    const b = makeCommit({ sha: "b".repeat(40) });
    const files = [makeFile({ path: "src/a.ts" })];
    const first = selectCommitView({
      commits: [a, b],
      files,
      activeSHA: a.sha,
    });
    const switched = selectCommitView({
      commits: [a, b],
      files,
      activeSHA: b.sha,
    });
    const moreFiles = selectCommitView({
      commits: [a, b],
      files: [...files, makeFile({ path: "src/b.ts" })],
      activeSHA: a.sha,
    });

    expect(switched.signature).not.toBe(first.signature);
    expect(moreFiles.signature).not.toBe(first.signature);
  });
});

describe("selectCommitPaneStatus", () => {
  const sha = "a".repeat(40);

  test("reports failures before loading and loading before empty states", () => {
    const listError = new Error("list failed");
    const diffError = new Error("diff failed");

    expect(
      selectCommitPaneStatus(
        makeCommitsController({
          commitsError: listError,
          commitsLoading: true,
          diffError,
        }),
      ),
    ).toEqual({ kind: "list-error", error: listError });
    expect(
      selectCommitPaneStatus(
        makeCommitsController({ commitsLoading: true, diffError }),
      ),
    ).toEqual({ kind: "list-loading" });
    expect(
      selectCommitPaneStatus(
        makeCommitsController({ diffError, activeSHA: sha }),
      ),
    ).toEqual({ kind: "diff-error", error: diffError });
  });

  test("reports the active commit diff loading and empty states", () => {
    expect(
      selectCommitPaneStatus(
        makeCommitsController({
          commits: [makeCommit({ sha })],
          activeSHA: null,
        }),
      ),
    ).toEqual({ kind: "diff-loading" });
    expect(
      selectCommitPaneStatus(
        makeCommitsController({
          commits: [makeCommit({ sha })],
          activeSHA: sha,
          diff: { sha, files: [], additions: 0, deletions: 0 },
        }),
      ),
    ).toEqual({ kind: "no-changes" });
    expect(selectCommitPaneStatus(makeCommitsController())).toEqual({
      kind: "no-commits",
    });
    expect(
      selectCommitPaneStatus(
        makeCommitsController({
          commits: [makeCommit({ sha })],
          activeSHA: sha,
          diff: {
            sha,
            files: [makeFile({ path: "src/a.ts" })],
            additions: 0,
            deletions: 0,
          },
        }),
      ),
    ).toEqual({ kind: "ready" });
  });

  test("is ready when no controller exists", () => {
    expect(selectCommitPaneStatus(undefined)).toEqual({ kind: "ready" });
  });
});
