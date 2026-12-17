import { describe, expect, mock, test } from "bun:test";
import type { Walkthrough, WalkthroughStep } from "../../../lib/types";
import { makeCommit, makeFile } from "../../../test/fixtures";
import { selectCommitView } from "./commits";
import { fileKey } from "./diffFile";
import {
  selectDiffPane,
  selectEmptyNotice,
  selectPathView,
  type DiffPaneModel,
  type PathView,
} from "./diffPane";
import type { DiffFileEntry } from "./diffSelection";

function entriesFor(files: ReturnType<typeof makeFile>[]): DiffFileEntry[] {
  return files.map((file, index) => ({
    file,
    index,
    key: fileKey(file, index),
  }));
}

function step(id: string, title: string, path: string): WalkthroughStep {
  return {
    id,
    title,
    additions: 0,
    deletions: 0,
    files: [{ path, hunks: [0] }],
  };
}

function walkthrough(steps: WalkthroughStep[]): Walkthrough {
  return { steps };
}

const noPath: PathView = {
  entries: [],
  activeIndex: -1,
  steps: [],
};

describe("selectPathView", () => {
  test("resolves the selected step or falls back to the first", () => {
    const files = [
      makeFile({ path: "src/a.ts" }),
      makeFile({ path: "src/b.ts" }),
    ];
    const walk = walkthrough([
      step("first", "First", "src/a.ts"),
      step("second", "Second", "src/b.ts"),
    ]);

    const selected = selectPathView(files, walk, "second");
    expect(selected.activeStep?.id).toBe("second");
    expect(selected.activeIndex).toBe(1);
    expect(selected.entries.map((entry) => entry.file.path)).toEqual([
      "src/b.ts",
    ]);

    const fallback = selectPathView(files, walk, "missing");
    expect(fallback.activeStep?.id).toBe("first");
    expect(fallback.activeIndex).toBe(0);
  });
});

describe("selectDiffPane", () => {
  test("files mode keeps the filtered pane entries and the searched nav entries", () => {
    const files = [
      makeFile({ path: "src/a.ts" }),
      makeFile({ path: "src/b.ts" }),
    ];
    const visible = entriesFor(files);
    const matched = visible.slice(0, 1);
    const model = selectDiffPane({
      diffMode: "files",
      commitCount: 1,
      visible,
      matched,
      pathView: noPath,
      onSelectStep: () => {},
      onSelectCommit: () => {},
    });

    expect(model.kind).toBe("files");
    expect(model.entries).toBe(visible);
    expect(model.navEntries).toBe(matched);
    expect(model.signature).toBe("src/a.ts:0");
    expect(model.focusModeApplies).toBe(true);
    expect(model.stepNavigation).toBeUndefined();
    expect(model.pager).toBeUndefined();
  });

  test("steps mode builds step navigation and a guarded pager", () => {
    const files = [
      makeFile({ path: "src/a.ts" }),
      makeFile({ path: "src/b.ts" }),
    ];
    const pathView = selectPathView(
      files,
      walkthrough([
        step("first", "First", "src/a.ts"),
        step("second", "Second", "src/b.ts"),
      ]),
      "second",
    );
    const onSelectStep = mock(() => {});
    const model = selectDiffPane({
      diffMode: "path",
      commitCount: 1,
      visible: entriesFor(files),
      matched: entriesFor(files),
      pathView,
      onSelectStep,
      onSelectCommit: () => {},
    });

    expect(model.kind).toBe("steps");
    if (model.kind !== "steps") return;
    expect(model.entries.map((entry) => entry.file.path)).toEqual(["src/b.ts"]);
    expect(model.focusModeApplies).toBe(false);
    expect(model.activeStep?.id).toBe("second");
    expect(model.stepNavigation.ids).toEqual(["first", "second"]);
    expect(model.stepNavigation.activeID).toBe("second");
    expect(model.stepNavigation.onSelect).toBe(onSelectStep);
    expect(model.pager?.kind).toBe("steps");
    expect(model.pager?.index).toBe(1);
    expect(model.pager?.count).toBe(2);
    model.pager?.onPrevious();
    expect(onSelectStep).toHaveBeenCalledWith("first");
    model.pager?.onNext();
    expect(onSelectStep).toHaveBeenCalledTimes(1);
  });

  test("commits mode uses the commit view for entries, navigation and pager", () => {
    const file = makeFile({ path: "src/a.ts" });
    const first = makeCommit({ sha: "a".repeat(40), title: "First" });
    const second = makeCommit({ sha: "b".repeat(40), title: "Second" });
    const commitView = selectCommitView({
      commits: [first, second],
      files: [file],
      activeSHA: second.sha,
    });
    const onSelectCommit = mock(() => {});
    const model = selectDiffPane({
      diffMode: "commits",
      commitCount: 2,
      visible: entriesFor([file]),
      matched: entriesFor([file]),
      pathView: noPath,
      onSelectStep: () => {},
      commitView,
      onSelectCommit,
    });

    expect(model.kind).toBe("commits");
    if (model.kind !== "commits") return;
    expect(model.entries).toBe(commitView.entries);
    expect(model.signature).toBe(commitView.signature);
    expect(model.focusModeApplies).toBe(false);
    expect(model.stepNavigation.ids).toEqual([first.sha, second.sha]);
    expect(model.stepNavigation.activeID).toBe(second.sha);
    expect(model.stepNavigation.onSelect).toBe(onSelectCommit);
    expect(model.pager?.kind).toBe("commits");
    expect(model.pager?.title).toBe("Second");
    expect(model.pager?.sha).toBe(second.sha);
    model.pager?.onPrevious();
    expect(onSelectCommit).toHaveBeenCalledWith(first.sha);
    model.pager?.onNext();
    expect(onSelectCommit).toHaveBeenCalledTimes(1);
  });

  test("falls back to files when a grouped mode has no data", () => {
    const files = [makeFile({ path: "src/a.ts" })];
    const visible = entriesFor(files);
    const commitView = selectCommitView({
      commits: [makeCommit()],
      files,
      activeSHA: "a".repeat(40),
    });

    const noCommits = selectDiffPane({
      diffMode: "commits",
      commitCount: 0,
      visible,
      matched: visible,
      pathView: noPath,
      commitView,
      onSelectStep: () => {},
      onSelectCommit: () => {},
    });
    const noSteps = selectDiffPane({
      diffMode: "path",
      commitCount: 1,
      visible,
      matched: visible,
      pathView: noPath,
      onSelectStep: () => {},
      onSelectCommit: () => {},
    });

    expect(noCommits.kind).toBe("files");
    expect(noSteps.kind).toBe("files");
  });
});

describe("selectEmptyNotice", () => {
  const files = [makeFile({ path: "src/a.ts" })];
  const baseInput = {
    commitCount: 1,
    matched: entriesFor(files),
    pathView: noPath,
    onSelectStep: () => {},
    onSelectCommit: () => {},
  };

  const selectionFor = (kindCount: number, lowCount = 0) => ({
    kindFiltered: files.slice(0, kindCount),
    lowCount,
  });

  test("picks the filter or cosmetic notice for an empty files pane", () => {
    const model = selectDiffPane({
      ...baseInput,
      diffMode: "files",
      visible: [],
    });
    expect(selectEmptyNotice(model, selectionFor(0))).toBe("filters");
    expect(selectEmptyNotice(model, selectionFor(1))).toBe("cosmetic");
  });

  test("picks the low-focus notice when every remaining file is low-focus", () => {
    const model = selectDiffPane({
      ...baseInput,
      diffMode: "files",
      visible: [],
    });
    expect(selectEmptyNotice(model, selectionFor(4, 1))).toBe("low-focus");
  });

  test("picks the no-hunks notice for an empty step", () => {
    const model = selectDiffPane({
      ...baseInput,
      diffMode: "path",
      visible: [],
      pathView: {
        entries: [],
        activeIndex: 0,
        activeStep: step("first", "First", "src/a.ts"),
        steps: [step("first", "First", "src/a.ts")],
      },
    });
    expect(selectEmptyNotice(model, selectionFor(0))).toBe("no-hunks");
  });

  test("leaves non-empty panes and commits mode alone", () => {
    const filesModel: DiffPaneModel = selectDiffPane({
      ...baseInput,
      diffMode: "files",
      visible: entriesFor(files),
    });
    const commitsModel = selectDiffPane({
      ...baseInput,
      diffMode: "commits",
      visible: [],
      commitView: selectCommitView({
        commits: [makeCommit()],
        files: [],
        activeSHA: null,
      }),
    });
    expect(selectEmptyNotice(filesModel, selectionFor(1))).toBeNull();
    expect(selectEmptyNotice(commitsModel, selectionFor(0))).toBeNull();
  });
});
