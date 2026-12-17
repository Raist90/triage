import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useUIStore } from "../../../stores/ui";
import type { DiffFile, Walkthrough } from "../../../lib/types";
import {
  makeCommentsController,
  makeCommit,
  makeCommitDiff,
  makeCommitsController,
  makeFile,
  makeHunk,
  makeInlineComment,
  makeLine,
  makePR,
} from "../../../test/fixtures";
import type { PR } from "../../../lib/types";
import type { CommitsController } from "./useCommits";
import type { DiffCommentsController } from "./useDiffComments";
import {
  ReviewFindingsContext,
  type ReviewFindingsValue,
} from "./ReviewFindingsContext";
import { DiffView } from "./DiffView";

const initialUIState = useUIStore.getState();

beforeEach(() => {
  act(() => useUIStore.setState(initialUIState, true));
});

afterEach(() => {
  act(() => useUIStore.setState(initialUIState, true));
});

const headSHA = "abc1234def5678";

function fileA() {
  return makeFile({
    path: "src/a.ts",
    hunks: [
      makeHunk({
        header: "@@ -1,2 +1,2 @@",
        lines: [
          makeLine({
            kind: "context",
            oldNumber: 1,
            newNumber: 1,
            text: "shared context",
          }),
          makeLine({ kind: "add", newNumber: 2, text: "alpha added" }),
        ],
      }),
    ],
  });
}

function fileB() {
  return makeFile({
    path: "src/b.ts",
    hunks: [
      makeHunk({
        header: "@@ -1,2 +1,2 @@",
        lines: [
          makeLine({
            kind: "context",
            oldNumber: 1,
            newNumber: 1,
            text: "beta context",
          }),
          makeLine({ kind: "add", newNumber: 2, text: "beta added" }),
        ],
      }),
    ],
  });
}

function mockPaneGeometry(
  pane: HTMLElement,
  heights: number[],
  geometry: { scrollTop: number; clientHeight: number; scrollHeight: number },
) {
  const { scrollTop, clientHeight, scrollHeight } = geometry;
  Object.defineProperties(pane, {
    scrollTop: { value: scrollTop, configurable: true },
    clientHeight: { value: clientHeight, configurable: true },
    scrollHeight: { value: scrollHeight, configurable: true },
  });
  Object.defineProperty(pane, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ top: 0, bottom: clientHeight }),
  });
  let top = -scrollTop;
  for (const [index, section] of Array.from(
    pane.querySelectorAll("section"),
  ).entries()) {
    const sectionTop = top;
    const bottom = sectionTop + heights[index];
    Object.defineProperty(section, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ top: sectionTop, bottom }),
    });
    top = bottom;
  }
}

type RenderDiffOverrides = {
  files?: DiffFile[];
  canComment?: boolean;
  focusTarget?: {
    path: string;
    line?: number;
    findingID?: string;
    commentID?: number;
    token: number;
  };
  comments?: DiffCommentsController;
  commits?: CommitsController;
  pr?: Partial<PR>;
  findings?: ReviewFindingsValue;
  semantic?: boolean;
  walkthrough?: Walkthrough;
  mode?: "files" | "path" | "commits";
};

function diffElement(overrides: RenderDiffOverrides = {}) {
  const files = overrides.files ?? [fileA(), fileB()];
  return (
    <ReviewFindingsContext value={overrides.findings ?? { stale: false }}>
      <DiffView
        pr={makePR({ headSHA, ...overrides.pr })}
        files={files}
        semanticAvailable={overrides.semantic ?? false}
        walkthrough={overrides.walkthrough}
        comments={overrides.comments ?? makeCommentsController()}
        commits={overrides.commits}
        headSHA={headSHA}
        canComment={overrides.canComment ?? false}
        viewerLogin="viewer"
        focusTarget={overrides.focusTarget}
      />
    </ReviewFindingsContext>
  );
}

function renderDiff(overrides: RenderDiffOverrides = {}) {
  if (overrides.mode) {
    act(() => useUIStore.setState({ diffMode: overrides.mode }));
  }
  return render(diffElement(overrides));
}

function openFiles() {
  fireEvent.click(screen.getByRole("button", { name: /^Files/ }));
  return screen.getByRole("dialog", { name: "Diff files" });
}

describe("DiffView", () => {
  test("the strip owns the PR facts", () => {
    renderDiff();
    expect(screen.getByText("2 files")).toBeDefined();
    expect(screen.getByText("+12")).toBeDefined();
    expect(screen.getByText("−4")).toBeDefined();
    expect(screen.getByText("3 commits")).toBeDefined();
    expect(screen.getByText("Checks passing")).toBeDefined();
    expect(screen.getByText("abc1234")).toBeDefined();
  });

  test("opens the first file and keeps the rest collapsed", () => {
    renderDiff();
    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.queryByText("beta added")).toBeNull();
  });

  test("j moves the keyboard selection to the next file header", () => {
    renderDiff();
    fireEvent.keyDown(window, { key: "j" });

    expect(screen.getByText("beta added")).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();
  });

  test("k moves back, and the first file does not wrap", () => {
    renderDiff();

    fireEvent.keyDown(window, { key: "j" });
    expect(screen.getByText("beta added")).toBeDefined();

    fireEvent.keyDown(window, { key: "k" });
    expect(screen.getByText("alpha added")).toBeDefined();

    fireEvent.keyDown(window, { key: "k" });
    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.queryByText("beta added")).toBeNull();
  });

  test("slash opens the Files popover and focuses its filter", async () => {
    renderDiff();

    fireEvent.keyDown(window, { key: "/" });

    const dialog = screen.getByRole("dialog", { name: "Diff files" });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByLabelText("Filter files"),
      ),
    );
  });

  test("the file filter narrows the popover without closing the open file", () => {
    renderDiff();
    const dialog = openFiles();

    fireEvent.change(within(dialog).getByLabelText("Filter files"), {
      target: { value: "b.ts" },
    });

    expect(within(dialog).queryByText("a.ts")).toBeNull();
    expect(within(dialog).getByText("b.ts")).toBeDefined();
    expect(within(dialog).getByText("1 of 2 files")).toBeDefined();
    expect(screen.getByText("alpha added")).toBeDefined();
  });

  test("selecting a file in the popover opens and collapses the previous one", () => {
    renderDiff();
    const dialog = openFiles();

    fireEvent.click(within(dialog).getByRole("button", { name: /b\.ts/ }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("beta added")).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();
  });

  test("a review finding jump opens the target file", () => {
    renderDiff({ focusTarget: { path: "src/b.ts", line: 2, token: 1 } });

    expect(screen.getByText("beta added")).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();
  });

  test("a review finding in another step switches to that step", () => {
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "Change a",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
        {
          id: "step-2",
          title: "Change b",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/b.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({
      walkthrough,
      mode: "path",
      focusTarget: { path: "src/b.ts", line: 2, token: 1 },
    });

    expect(screen.getByText("beta added")).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();
  });

  test("a finding jump centres its thread in one-at-a-time mode", () => {
    const scrollIntoView = mock(() => {});
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      render(
        <ReviewFindingsContext
          value={{
            review: {
              findings: [
                {
                  id: "finding-1",
                  file: "src/b.ts",
                  line: 2,
                  severity: "warning",
                  category: "risk",
                  anchored: true,
                  claim: "The claim.",
                  title: "The finding",
                },
              ],
              verdict: { safeToMerge: true, summary: "Safe" },
            },
            stale: false,
          }}
        >
          <DiffView
            pr={makePR({ headSHA })}
            files={[fileA(), fileB()]}
            semanticAvailable={false}
            comments={makeCommentsController()}
            headSHA={headSHA}
            canComment={false}
            viewerLogin="viewer"
            focusTarget={{
              path: "src/b.ts",
              line: 2,
              findingID: "finding-1",
              token: 1,
            }}
          />
        </ReviewFindingsContext>,
      );

      expect(
        document.querySelector("[data-finding-id='finding-1']"),
      ).not.toBeNull();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  test("a published finding is replaced by its pending comment and the comment is the jump target", () => {
    const scrollIntoView = mock(() => {});
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const comments = makeCommentsController({
        comments: [
          makeInlineComment({
            id: 77,
            body: "Published body.",
            commitID: "old-head-before-rebase",
            findingID: "finding-1",
            pending: true,
            path: "src/b.ts",
            line: 2,
          }),
        ],
      });
      render(
        <ReviewFindingsContext
          value={{
            review: {
              findings: [
                {
                  id: "finding-1",
                  file: "src/b.ts",
                  line: 2,
                  severity: "warning",
                  category: "risk",
                  anchored: true,
                  claim: "The claim.",
                  title: "The finding",
                },
              ],
              verdict: { safeToMerge: true, summary: "Safe" },
            },
            stale: false,
          }}
        >
          <DiffView
            pr={makePR({ headSHA })}
            files={[fileB()]}
            semanticAvailable={false}
            comments={comments}
            headSHA={headSHA}
            canComment={false}
            viewerLogin="viewer"
            focusTarget={{
              path: "src/b.ts",
              line: 2,
              commentID: 77,
              token: 1,
            }}
          />
        </ReviewFindingsContext>,
      );

      expect(screen.queryByText("The finding")).toBeNull();
      expect(screen.getByText("Published body.")).toBeDefined();
      expect(screen.getByText("Pending")).toBeDefined();
      expect(document.querySelector("[data-comment-id='77']")).not.toBeNull();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  test("the comment composer anchors to the clicked line and head commit", async () => {
    let submitted: Parameters<DiffCommentsController["submit"]>[0] | null =
      null;
    const comments = makeCommentsController({
      submit: async (input) => {
        submitted = input;
        return null;
      },
    });
    renderDiff({ canComment: true, comments });

    const lineButtons = screen.getAllByRole("button", {
      name: "Comment on this line",
    });
    fireEvent.click(lineButtons[1]);

    fireEvent.change(
      screen.getByPlaceholderText("Leave a comment on this line…"),
      {
        target: { value: "Please extract this." },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() =>
      expect(submitted).toEqual({
        body: "Please extract this.",
        path: "src/a.ts",
        line: 2,
        side: "RIGHT",
        commitId: headSHA,
      }),
    );
    expect(
      screen.queryByPlaceholderText("Leave a comment on this line…"),
    ).toBeNull();
  });

  test("renders existing comments on the matching side and line, at any commit", () => {
    const comments = makeCommentsController({
      comments: [
        {
          id: 7,
          author: "octocat",
          body: "Existing thread",
          // Written before a rebase and push: the head moved, the line did not.
          commitID: "old-head-before-rebase",
          anchorText: "alpha added",
          createdAt: "2026-06-15T11:50:00Z",
          path: "src/a.ts",
          side: "RIGHT",
          line: 2,
        },
      ],
    });
    renderDiff({ comments });

    expect(screen.getByText("Existing thread")).toBeDefined();
    expect(screen.queryByText("Outdated")).toBeNull();
  });

  test("a comment whose line changed is marked outdated without its old code", () => {
    const comments = makeCommentsController({
      comments: [
        makeInlineComment({
          id: 7,
          author: "octocat",
          body: "Still applies.",
          path: "src/a.ts",
          line: 2,
          commitID: "old-head-before-rebase",
          anchorText: "alpha added",
        }),
        makeInlineComment({
          id: 8,
          author: "octocat",
          body: "Check this.",
          path: "src/a.ts",
          line: 2,
          commitID: "old-head-before-rebase",
          anchorText: "alpha before the fix",
        }),
      ],
    });
    renderDiff({ comments });

    expect(screen.getByText("Outdated")).toBeDefined();
    expect(screen.queryByText("alpha before the fix")).toBeNull();
  });

  test("the inline-comment toggle hides threads without hiding code", () => {
    const comments = makeCommentsController({
      comments: [
        makeInlineComment({
          id: 7,
          author: "octocat",
          body: "Existing thread",
          path: "src/a.ts",
          line: 2,
          commitID: headSHA,
        }),
      ],
    });
    renderDiff({ comments });
    expect(screen.getByText("Existing thread")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Hide inline comments" }),
    );

    expect(screen.queryByText("Existing thread")).toBeNull();
    expect(screen.getByText("alpha added")).toBeDefined();
  });

  test("the strip masks whole-line comments and restores them", () => {
    const file = makeFile({
      path: "src/comment.ts",
      hunks: [
        makeHunk({
          header: "@@ -1,2 +1,2 @@",
          lines: [
            makeLine({
              kind: "add",
              newNumber: 1,
              text: "// hidden note",
              spans: [{ text: "// hidden note", kind: "comment" }],
            }),
            makeLine({
              kind: "add",
              newNumber: 2,
              text: "const kept = 1;",
              spans: [{ text: "const kept = 1;", kind: "keyword" }],
            }),
          ],
        }),
      ],
    });
    renderDiff({ files: [file] });

    expect(screen.getByText("// hidden note")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Strip code comments" }),
    );

    expect(screen.queryByText("// hidden note")).toBeNull();
    expect(screen.getByText("const kept = 1;")).toBeDefined();
    const row = document.querySelector('[data-comment-hidden="true"]');
    expect(row).not.toBeNull();
    expect(row!.textContent).toContain("1");

    fireEvent.click(screen.getByRole("button", { name: "Show code comments" }));

    expect(screen.getByText("// hidden note")).toBeDefined();
  });

  test("a finding anchored to a masked comment line still renders", () => {
    act(() => useUIStore.setState({ stripCodeComments: true }));
    const file = makeFile({
      path: "src/comment.ts",
      hunks: [
        makeHunk({
          header: "@@ -1,1 +1,1 @@",
          lines: [
            makeLine({
              kind: "add",
              newNumber: 1,
              text: "// hidden note",
              spans: [{ text: "// hidden note", kind: "comment" }],
            }),
          ],
        }),
      ],
    });
    render(
      <ReviewFindingsContext
        value={{
          review: {
            findings: [
              {
                id: "finding-comment",
                file: "src/comment.ts",
                line: 1,
                severity: "warning",
                category: "risk",
                anchored: true,
                claim: "The claim.",
                title: "The comment finding",
              },
            ],
            verdict: { safeToMerge: true, summary: "Safe" },
          },
          stale: false,
        }}
      >
        <DiffView
          pr={makePR({ headSHA })}
          files={[file]}
          semanticAvailable={false}
          comments={makeCommentsController()}
          headSHA={headSHA}
          canComment={false}
          viewerLogin="viewer"
        />
      </ReviewFindingsContext>,
    );

    expect(screen.getByText("The comment finding")).toBeDefined();
    expect(
      document.querySelector('[data-comment-hidden="true"]'),
    ).not.toBeNull();
  });

  test("the raw patch fallback is unchanged while stripping is on", () => {
    act(() => useUIStore.setState({ stripCodeComments: true }));
    const raw = makeFile({
      path: "src/raw.txt",
      hunks: [],
      patch: "@@ -1 +1 @@\n-old line\n+// raw comment",
    });
    renderDiff({ files: [raw] });

    expect(screen.getByText("+// raw comment")).toBeDefined();
  });

  test("semantic changes appear in a hunk chip on demand", () => {
    const file = fileA();
    file.semantic = [
      {
        changeType: "added",
        entityType: "function",
        entityName: "checkout",
        startLine: 2,
        endLine: 2,
      },
    ];
    renderDiff({ files: [file], semantic: true });

    expect(screen.queryByText("checkout")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "1 added in this hunk" }),
    );
    expect(screen.getByText("checkout")).toBeDefined();
  });

  test("falls back to a raw patch when the server did not structure a file", () => {
    const raw = makeFile({
      path: "src/raw.txt",
      hunks: [],
      patch: "@@ -1 +1 @@\n-old line\n+new line",
    });
    renderDiff({ files: [raw] });

    expect(screen.getByText(/@@ -1 \+1 @@/)).toBeDefined();
    expect(screen.getByText(/\+new line/)).toBeDefined();
  });

  test("the file header collapses and reopens its patch", () => {
    renderDiff();
    const section = screen.getByText("alpha added").closest("section");
    expect(section).not.toBeNull();
    const header = within(section!).getByRole("button", { name: /a\.ts/ });

    fireEvent.click(header);
    expect(screen.queryByText("alpha added")).toBeNull();

    fireEvent.click(header);
    expect(screen.getByText("alpha added")).toBeDefined();
  });

  test("a hidden file kind leaves the popover and can be cleared again", () => {
    const a = fileA();
    a.kinds = ["test"];
    renderDiff({ files: [a, fileB()] });
    const dialog = openFiles();

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Tests, 1 file, shown",
      }),
    );

    expect(within(dialog).queryByText("a.ts")).toBeNull();
    expect(screen.queryByText("alpha added")).toBeNull();
    expect(within(dialog).getByText("1 hidden")).toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
    expect(within(dialog).getByText("a.ts")).toBeDefined();
    expect(within(dialog).getByText("2 of 2 files")).toBeDefined();
  });

  test("cosmetic-only files are hidden by default and can be shown", () => {
    const a = fileA();
    a.semantic = [
      {
        changeType: "modified",
        entityType: "rule",
        entityName: ".a",
        cosmetic: true,
      },
    ];
    renderDiff({ files: [a, fileB()] });
    const dialog = openFiles();

    expect(within(dialog).queryByText("a.ts")).toBeNull();
    expect(within(dialog).getByText("1 cosmetic")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Hide cosmetic-only files" }),
    );
    expect(within(dialog).getByText("a.ts")).toBeDefined();
  });

  test("an empty pane from hidden kinds offers Clear filters and restores the files", () => {
    const a = fileA();
    a.kinds = ["test"];
    renderDiff({ files: [a] });
    const dialog = openFiles();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Tests, 1 file, shown",
      }),
    );

    expect(screen.getByText("All files are hidden by filters.")).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(screen.queryByText("All files are hidden by filters.")).toBeNull();
    expect(screen.getByText("alpha added")).toBeDefined();
    expect(useUIStore.getState().hiddenFileKinds).toEqual([]);
  });

  test("an empty pane of cosmetic-only files offers Show them", () => {
    const a = fileA();
    a.semantic = [
      {
        changeType: "modified",
        entityType: "rule",
        entityName: ".a",
        cosmetic: true,
      },
    ];
    renderDiff({ files: [a] });

    expect(screen.getByText("All files are cosmetic-only.")).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show them" }));

    expect(screen.getByText("alpha added")).toBeDefined();
  });

  test("an empty step shows the no-hunks notice", () => {
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "empty",
          title: "No matching file",
          additions: 0,
          deletions: 0,
          files: [{ path: "src/missing.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({ files: [fileA()], walkthrough, mode: "path" });

    expect(
      screen.getByText("This step has no renderable hunks."),
    ).toBeDefined();
  });

  test("an empty pane from the low-focus filter offers to show those files", () => {
    const a = fileA();
    a.review = { band: "low", score: 10, changes: {}, signals: {} };
    renderDiff({ files: [a] });
    const dialog = openFiles();

    fireEvent.click(within(dialog).getByRole("button", { name: /Low focus/ }));

    expect(
      screen.getByText("All files are hidden by the low-focus filter."),
    ).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Show low-focus files" }),
    );

    expect(screen.getByText("alpha added")).toBeDefined();
    expect(useUIStore.getState().hideLowPriority).toBe(false);
  });

  test("low-focus files can be hidden from the popover", () => {
    const a = fileA();
    a.review = { band: "low", score: 10, changes: {}, signals: {} };
    const b = fileB();
    b.review = { band: "high", score: 90, changes: {}, signals: {} };
    renderDiff({ files: [a, b] });
    const dialog = openFiles();

    fireEvent.click(within(dialog).getByRole("button", { name: /Low focus/ }));

    expect(within(dialog).queryByText("a.ts")).toBeNull();
    expect(within(dialog).getByText("1 of 2 files")).toBeDefined();
  });

  test("the sort choice is a radio group in the popover", () => {
    const a = fileA();
    a.review = { band: "low", score: 10, changes: {}, signals: {} };
    renderDiff({ files: [a, fileB()] });
    const dialog = openFiles();
    const group = within(dialog).getByRole("radiogroup", {
      name: "Sort diff files",
    });
    const priority = within(group).getByRole("radio", { name: "Priority" });

    expect(priority.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(within(group).getByRole("radio", { name: "Path" }));

    expect(
      within(group)
        .getByRole("radio", { name: "Path" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  test("arrow keys move focus with the sort selection", () => {
    const a = fileA();
    a.review = { band: "low", score: 10, changes: {}, signals: {} };
    renderDiff({ files: [a, fileB()] });
    const dialog = openFiles();
    const group = within(dialog).getByRole("radiogroup", {
      name: "Sort diff files",
    });
    const priority = within(group).getByRole("radio", { name: "Priority" });
    const path = within(group).getByRole("radio", { name: "Path" });

    priority.focus();
    fireEvent.keyDown(priority, { key: "ArrowRight" });

    expect(path.getAttribute("aria-checked")).toBe("true");
    expect(path.getAttribute("tabindex")).toBe("0");
    expect(priority.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(path);
  });

  test("binary files and empty patches have their own copy", () => {
    const binary = makeFile({
      path: "src/logo.png",
      binary: true,
      hunks: [],
    });
    const { unmount } = renderDiff({ files: [binary] });
    expect(screen.getByText("Binary file changed.")).toBeDefined();
    unmount();

    const empty = makeFile({ path: "src/empty.txt", hunks: [], patch: "" });
    renderDiff({ files: [empty] });
    expect(screen.getByText("No textual changes.")).toBeDefined();
  });

  test("unanchored semantic changes stay collapsed until asked for", () => {
    const file = fileA();
    file.semantic = [
      {
        changeType: "modified",
        entityType: "function",
        entityName: "orphan",
        startLine: 50,
        endLine: 50,
      },
    ];
    renderDiff({ files: [file], semantic: true });

    expect(screen.queryByText("orphan")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: /unanchored semantic change/ }),
    );
    expect(screen.getByText("orphan")).toBeDefined();
  });

  test("the author can delete their inline comment after confirming", async () => {
    let removed: number | null = null;
    const comments = makeCommentsController({
      comments: [
        makeInlineComment({
          id: 7,
          author: "viewer",
          body: "Existing thread",
          path: "src/a.ts",
          line: 2,
          side: "RIGHT",
          commitID: headSHA,
        }),
      ],
      remove: async (id) => {
        removed = id;
        return null;
      },
    });
    renderDiff({ comments });

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete comment" }));

    await waitFor(() => expect(removed).toBe(7));
  });

  test("Escape closes the composer without submitting", () => {
    const comments = makeCommentsController({
      submit: async () => {
        throw new Error("must not submit");
      },
    });
    renderDiff({ canComment: true, comments });

    fireEvent.click(
      screen.getAllByRole("button", { name: "Comment on this line" })[1],
    );
    const composer = screen.getByPlaceholderText(
      "Leave a comment on this line…",
    );
    fireEvent.change(composer, { target: { value: "Draft" } });
    fireEvent.keyDown(composer, { key: "Escape" });

    expect(
      screen.queryByPlaceholderText("Leave a comment on this line…"),
    ).toBeNull();
  });

  test("a failed submit keeps the composer open with the error", async () => {
    const comments = makeCommentsController({
      submit: async () => "Could not post",
    });
    renderDiff({ canComment: true, comments });

    fireEvent.click(
      screen.getAllByRole("button", { name: "Comment on this line" })[1],
    );
    fireEvent.change(
      screen.getByPlaceholderText("Leave a comment on this line…"),
      {
        target: { value: "Please extract this." },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not post");
    expect(
      screen.getByPlaceholderText("Leave a comment on this line…"),
    ).toBeDefined();
  });

  test("focus mode opens every file and returns to one at a time", () => {
    renderDiff();

    fireEvent.click(screen.getByRole("button", { name: /^Files/ }));
    fireEvent.click(screen.getByRole("button", { name: "One at a time" }));
    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.getByText("beta added")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "One at a time" }));
    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.queryByText("beta added")).toBeNull();
  });

  test("Escape closes only the Files popover and restores the trigger", () => {
    renderDiff();
    const dialog = openFiles();
    const chip = within(dialog).getByRole("button", { name: "One at a time" });
    chip.focus();

    const onWindowKeyDown = mock(() => {});
    window.addEventListener("keydown", onWindowKeyDown);
    fireEvent.keyDown(chip, { key: "Escape" });
    window.removeEventListener("keydown", onWindowKeyDown);

    expect(screen.queryByRole("dialog", { name: "Diff files" })).toBeNull();
    expect(onWindowKeyDown).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Files/ }),
    );
  });

  test("path mode shows the active step and switches steps from the popover", () => {
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "Change a",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
        {
          id: "step-2",
          title: "Change b",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/b.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({ walkthrough });
    let dialog = openFiles();
    fireEvent.click(within(dialog).getByRole("button", { name: "Steps" }));

    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.queryByText("beta added")).toBeNull();

    dialog = screen.getByRole("dialog", { name: "Diff files" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Change b/ }));

    expect(screen.getByText("beta added")).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();
  });

  test("Steps mode filters step titles, Enter opens the match and the footer counts steps", () => {
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "Change a",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
        {
          id: "step-2",
          title: "Change b",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/b.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({ walkthrough });
    const dialog = openFiles();
    fireEvent.click(within(dialog).getByRole("button", { name: "Steps" }));

    expect(within(dialog).getByText("2 steps")).toBeDefined();
    expect(within(dialog).queryByText("2 of 2 files")).toBeNull();

    const input = within(dialog).getByLabelText("Filter steps");
    fireEvent.change(input, { target: { value: "Change b" } });

    expect(within(dialog).queryByText("Change a")).toBeNull();
    expect(within(dialog).getByText("1 of 2 steps")).toBeDefined();

    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.queryByRole("dialog", { name: "Diff files" })).toBeNull();
    expect(screen.getByText("beta added")).toBeDefined();
    expect(screen.queryByText("alpha added")).toBeNull();
  });

  test("Enter with no matching step keeps the popover open", () => {
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "Change a",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({ walkthrough });
    const dialog = openFiles();
    fireEvent.click(within(dialog).getByRole("button", { name: "Steps" }));

    const input = within(dialog).getByLabelText("Filter steps");
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(within(dialog).getByText("No steps match.")).toBeDefined();

    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.getByRole("dialog", { name: "Diff files" })).toBeDefined();
    expect(screen.getByText("alpha added")).toBeDefined();
  });

  test("a file filter does not carry into Steps mode", () => {
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "Change a",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
        {
          id: "step-2",
          title: "Change b",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/b.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({ walkthrough });
    const dialog = openFiles();

    fireEvent.change(within(dialog).getByLabelText("Filter files"), {
      target: { value: "b.ts" },
    });
    expect(within(dialog).getByText("1 of 2 files")).toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "Steps" }));

    expect(
      (within(dialog).getByLabelText("Filter steps") as HTMLInputElement).value,
    ).toBe("");
    expect(within(dialog).getByText("Change a")).toBeDefined();
    expect(within(dialog).getByText("Change b")).toBeDefined();
    expect(within(dialog).getByText("2 steps")).toBeDefined();
  });

  test("the filter input takes two Escapes: clear the query, then close", () => {
    renderDiff();
    const dialog = openFiles();
    const input = within(dialog).getByLabelText("Filter files");
    fireEvent.change(input, { target: { value: "b.ts" } });

    const onWindowKeyDown = mock(() => {});
    window.addEventListener("keydown", onWindowKeyDown);
    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.getByRole("dialog", { name: "Diff files" })).toBeDefined();
    expect((input as HTMLInputElement).value).toBe("");
    expect(onWindowKeyDown).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Escape" });
    window.removeEventListener("keydown", onWindowKeyDown);

    expect(screen.queryByRole("dialog", { name: "Diff files" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Files/ }),
    );
  });

  test("path mode renders only the hunks a step owns", () => {
    const file = makeFile({
      path: "src/a.ts",
      hunks: [
        makeHunk({
          header: "@@ -1,1 +1,2 @@",
          oldStart: 1,
          oldCount: 1,
          newStart: 1,
          newCount: 2,
          lines: [
            makeLine({
              kind: "context",
              oldNumber: 1,
              newNumber: 1,
              text: "first context",
            }),
            makeLine({ kind: "add", newNumber: 2, text: "first hunk" }),
          ],
        }),
        makeHunk({
          header: "@@ -10,1 +10,2 @@",
          oldStart: 10,
          oldCount: 1,
          newStart: 10,
          newCount: 2,
          lines: [
            makeLine({
              kind: "context",
              oldNumber: 10,
              newNumber: 10,
              text: "second context",
            }),
            makeLine({ kind: "add", newNumber: 11, text: "second hunk" }),
          ],
        }),
      ],
    });
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "First hunk",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({ files: [file], walkthrough });
    const dialog = openFiles();
    fireEvent.click(within(dialog).getByRole("button", { name: "Steps" }));

    expect(screen.getByText("first hunk")).toBeDefined();
    expect(screen.queryByText("second hunk")).toBeNull();
  });

  test("the last file owns the selection when the pane is clamped at the bottom", async () => {
    const names = ["a", "b", "c", "d", "e"];
    const files = names.map((name) =>
      makeFile({
        path: `src/${name}.ts`,
        hunks: [
          makeHunk({
            lines: [
              makeLine({ kind: "add", newNumber: 1, text: `${name} added` }),
            ],
          }),
        ],
      }),
    );
    renderDiff({ files });
    const dialog = openFiles();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "One at a time" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close files" }));

    const pane = screen.getByText("a added").closest("section")!
      .parentElement as HTMLElement;
    mockPaneGeometry(pane, [400, 300, 200, 60, 40], {
      scrollTop: 500,
      clientHeight: 500,
      scrollHeight: 1000,
    });

    fireEvent.scroll(pane);

    const filesDialog = openFiles();
    await waitFor(() =>
      expect(
        within(filesDialog)
          .getByRole("button", { name: /e\.ts/ })
          .getAttribute("aria-current"),
      ).toBe("location"),
    );
  });
  test("unavailable Steps, Commits and Map are rendered disabled, not hidden", () => {
    renderDiff({ pr: { commitCount: 0 } });
    const dialog = openFiles();

    const one = within(dialog).getByRole("button", { name: "One at a time" });
    expect(one.getAttribute("aria-pressed")).toBe("true");
    expect(one.hasAttribute("disabled")).toBe(false);

    const steps = within(dialog).getByRole("button", { name: "Steps" });
    expect(steps.hasAttribute("disabled")).toBe(true);
    const commits = within(dialog).getByRole("button", { name: "Commits" });
    expect(commits.hasAttribute("disabled")).toBe(true);
    const map = within(dialog).getByRole("button", { name: "Map" });
    expect(map.hasAttribute("disabled")).toBe(true);
  });

  test("Commits mode keeps the same controls and only disables those that do not apply", () => {
    const sha = "a".repeat(40);
    const a = fileA();
    a.kinds = ["test"];
    a.review = { band: "high", score: 90, changes: {}, signals: {} };
    a.semantic = [
      {
        changeType: "modified",
        entityType: "rule",
        entityName: ".a",
        cosmetic: true,
      },
    ];
    const b = fileB();
    b.review = { band: "low", score: 10, changes: {}, signals: {} };
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "Change a",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
      ],
    };
    const commits = makeCommitsController({
      commits: [makeCommit({ sha, title: "Commit a" })],
      activeSHA: sha,
      diff: makeCommitDiff(sha, [fileA()]),
    });
    renderDiff({
      files: [a, b],
      semantic: true,
      walkthrough,
      commits,
    });
    let dialog = openFiles();

    expect(
      within(dialog)
        .getByRole("button", { name: /Tests/ })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(
      within(dialog)
        .getByRole("button", { name: "Map" })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(
      within(dialog)
        .getByRole("button", { name: "Steps" })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(
      within(dialog)
        .getByRole("button", { name: "Commits" })
        .hasAttribute("disabled"),
    ).toBe(false);

    fireEvent.click(within(dialog).getByRole("button", { name: "Commits" }));

    expect(useUIStore.getState().diffMode).toBe("commits");
    dialog = screen.getByRole("dialog", { name: "Diff files" });
    expect(within(dialog).getByLabelText("Filter commits")).toBeDefined();
    expect(within(dialog).queryByText(/Commits show one commit/)).toBeNull();
    expect(within(dialog).getByText("Commit a")).toBeDefined();
    expect(within(dialog).getByText("1 commit")).toBeDefined();
    expect(within(dialog).getByText("1 cosmetic")).toBeDefined();

    const steps = within(dialog).getByRole("button", { name: "Steps" });
    expect(steps.hasAttribute("disabled")).toBe(false);
    expect(steps.getAttribute("aria-pressed")).toBe("false");
    const commitsButton = within(dialog).getByRole("button", {
      name: "Commits",
    });
    expect(commitsButton.hasAttribute("disabled")).toBe(false);
    expect(commitsButton.getAttribute("aria-pressed")).toBe("true");
    const one = within(dialog).getByRole("button", { name: "One at a time" });
    expect(one.hasAttribute("disabled")).toBe(false);
    expect(one.getAttribute("aria-pressed")).toBe("false");
    const map = within(dialog).getByRole("button", { name: "Map" });
    expect(map.hasAttribute("disabled")).toBe(true);
    expect(map.getAttribute("aria-pressed")).toBe("false");
    const kind = within(dialog).getByRole("button", { name: /Tests/ });
    expect(kind.hasAttribute("disabled")).toBe(true);
    const sort = within(dialog).getByRole("radiogroup", {
      name: "Sort diff files",
    });
    expect(
      within(sort)
        .getByRole("radio", { name: "Priority" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      within(sort)
        .getByRole("radio", { name: "Path" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      within(dialog)
        .getByRole("button", { name: /Low focus/ })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  test("Steps mode disables Files-only controls but keeps One at a time selectable", () => {
    act(() =>
      useUIStore.setState({
        hiddenFileKinds: ["test"],
        hideLowPriority: false,
      }),
    );
    const a = fileA();
    a.kinds = ["test"];
    a.review = { band: "high", score: 90, changes: {}, signals: {} };
    const b = fileB();
    b.review = { band: "low", score: 10, changes: {}, signals: {} };
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "Change a",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({ files: [a, b], walkthrough });
    const dialog = openFiles();
    fireEvent.click(within(dialog).getByRole("button", { name: "Steps" }));

    expect(useUIStore.getState().diffMode).toBe("path");
    expect(
      within(dialog)
        .getByRole("button", { name: "Steps" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    const one = within(dialog).getByRole("button", { name: "One at a time" });
    expect(one.hasAttribute("disabled")).toBe(false);
    expect(one.getAttribute("aria-pressed")).toBe("false");
    expect(
      within(dialog)
        .getByRole("button", { name: /Tests/ })
        .hasAttribute("disabled"),
    ).toBe(true);
    const clear = within(dialog).getByRole("button", { name: "Clear" });
    expect(clear.hasAttribute("disabled")).toBe(true);
    const sort = within(dialog).getByRole("radiogroup", {
      name: "Sort diff files",
    });
    expect(
      within(sort)
        .getByRole("radio", { name: "Priority" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      within(dialog)
        .getByRole("button", { name: /Low focus/ })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(within(dialog).getByLabelText("Filter steps")).toBeDefined();
    expect(within(dialog).getByText("Change a")).toBeDefined();
  });

  test("the commit pager shows position and title and j/k move between commits", () => {
    const c1 = makeCommit({ sha: "a".repeat(40) });
    const c2 = makeCommit({ sha: "b".repeat(40), title: "Second commit" });
    const c3 = makeCommit({ sha: "c".repeat(40), title: "Third commit" });
    const selectCommit = mock(() => {});
    const commits = makeCommitsController({
      commits: [c1, c2, c3],
      activeSHA: c2.sha,
      selectCommit,
      diff: makeCommitDiff(c2.sha, [fileA()]),
    });
    renderDiff({ commits, mode: "commits" });

    const group = screen.getByRole("group", { name: "Commits" });
    expect(within(group).getByText("2/3")).toBeDefined();
    expect(within(group).getByText("Second commit")).toBeDefined();
    expect(within(group).getByText("bbbbbbb")).toBeDefined();

    fireEvent.keyDown(window, { key: "j" });
    expect(selectCommit).toHaveBeenLastCalledWith(c3.sha);
    fireEvent.keyDown(window, { key: "k" });
    expect(selectCommit).toHaveBeenLastCalledWith(c1.sha);
  });

  test("a commit renders only its files, all expanded, with comments and findings suppressed", () => {
    const commitFile = makeFile({
      path: "src/c.ts",
      hunks: [
        makeHunk({
          header: "@@ -1,1 +1,2 @@",
          lines: [makeLine({ kind: "add", newNumber: 2, text: "gamma added" })],
        }),
      ],
    });
    const sha = "a".repeat(40);
    const commits = makeCommitsController({
      commits: [makeCommit({ sha })],
      activeSHA: sha,
      diff: makeCommitDiff(sha, [fileA(), commitFile]),
    });
    const comments = makeCommentsController({
      comments: [
        makeInlineComment({
          id: 7,
          body: "Existing thread",
          path: "src/a.ts",
          line: 2,
          commitID: headSHA,
        }),
      ],
    });
    renderDiff({
      files: [fileB()],
      canComment: true,
      comments,
      commits,
      mode: "commits",
      findings: {
        stale: false,
        review: {
          findings: [
            {
              id: "finding-1",
              file: "src/a.ts",
              line: 2,
              severity: "warning",
              category: "risk",
              anchored: true,
              claim: "The claim.",
              title: "The finding",
            },
          ],
          verdict: { safeToMerge: true, summary: "Safe" },
        },
      },
    });

    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.getByText("gamma added")).toBeDefined();
    expect(screen.queryByText("beta added")).toBeNull();
    expect(screen.queryByText("Existing thread")).toBeNull();
    expect(screen.queryByText("The finding")).toBeNull();
    expect(
      screen.queryAllByRole("button", { name: "Comment on this line" }),
    ).toHaveLength(0);
    expect(
      screen.queryByRole("button", { name: /inline comments/ }),
    ).toBeNull();
  });

  test("a finding jump leaves Commits mode and lands on the head hunk", async () => {
    const scrollIntoView = mock(() => {});
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const sha = "a".repeat(40);
      const commits = makeCommitsController({
        commits: [makeCommit({ sha })],
        activeSHA: sha,
        diff: makeCommitDiff(sha, [fileA()]),
      });
      const findings: ReviewFindingsValue = {
        stale: false,
        review: {
          findings: [
            {
              id: "finding-1",
              file: "src/b.ts",
              line: 2,
              severity: "warning",
              category: "risk",
              anchored: true,
              claim: "The claim.",
              title: "The finding",
            },
          ],
          verdict: { safeToMerge: true, summary: "Safe" },
        },
      };
      const view = renderDiff({
        commits,
        mode: "commits",
        findings,
      });
      expect(useUIStore.getState().diffMode).toBe("commits");

      view.rerender(
        diffElement({
          commits,
          findings,
          focusTarget: {
            path: "src/b.ts",
            line: 2,
            findingID: "finding-1",
            token: 1,
          },
        }),
      );

      await waitFor(() => expect(useUIStore.getState().diffMode).toBe("files"));
      expect(screen.getByText("beta added")).toBeDefined();
      await waitFor(() =>
        expect(
          document.querySelector("[data-finding-id='finding-1']"),
        ).not.toBeNull(),
      );
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  test("commit diff errors and empty commits render inside the pane", () => {
    const sha = "a".repeat(40);
    const retryDiff = mock(() => {});
    const first = renderDiff({
      commits: makeCommitsController({
        commits: [makeCommit({ sha })],
        activeSHA: sha,
        diffError: new Error("patch failed"),
        retryDiff,
      }),
      mode: "commits",
    });
    expect(screen.getByRole("alert").textContent).toContain("patch failed");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryDiff).toHaveBeenCalledTimes(1);
    first.unmount();
    act(() => useUIStore.setState(initialUIState, true));

    renderDiff({
      commits: makeCommitsController({
        commits: [makeCommit({ sha })],
        activeSHA: sha,
        diff: makeCommitDiff(sha, []),
      }),
      mode: "commits",
    });
    expect(screen.getByText("This commit has no file changes.")).toBeDefined();
  });

  test("commit list loading and errors render in the pane and popover", () => {
    const first = renderDiff({
      commits: makeCommitsController({ commitsLoading: true }),
      mode: "commits",
    });
    expect(screen.getByText("Loading commits")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /^Commits/ }));
    let dialog = screen.getByRole("dialog", { name: "Diff files" });
    expect(within(dialog).getByText("Loading commits…")).toBeDefined();
    first.unmount();
    act(() => useUIStore.setState(initialUIState, true));

    const retryCommits = mock(() => {});
    renderDiff({
      commits: makeCommitsController({
        commitsError: new Error("list failed"),
        retryCommits,
      }),
      mode: "commits",
    });
    expect(screen.getByRole("alert").textContent).toContain("list failed");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryCommits).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /^Commits/ }));
    dialog = screen.getByRole("dialog", { name: "Diff files" });
    expect(within(dialog).getByRole("alert").textContent).toContain(
      "list failed",
    );
  });
  test("One at a time, Steps and Commits are mutually exclusive", () => {
    const sha = "a".repeat(40);
    const commitFile = makeFile({
      path: "src/c.ts",
      hunks: [
        makeHunk({
          header: "@@ -1,1 +1,2 @@",
          lines: [
            makeLine({ kind: "add", newNumber: 2, text: "commit added" }),
          ],
        }),
      ],
    });
    const commits = makeCommitsController({
      commits: [makeCommit({ sha, title: "Commit a" })],
      activeSHA: sha,
      diff: makeCommitDiff(sha, [commitFile, fileA()]),
    });
    const walkthrough: Walkthrough = {
      steps: [
        {
          id: "step-1",
          title: "Change a",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/a.ts", hunks: [0] }],
        },
      ],
    };
    renderDiff({ walkthrough, commits });
    const dialog = openFiles();
    const one = within(dialog).getByRole("button", { name: "One at a time" });
    const steps = within(dialog).getByRole("button", { name: "Steps" });
    const commitsButton = within(dialog).getByRole("button", {
      name: "Commits",
    });

    expect(one.getAttribute("aria-pressed")).toBe("true");
    expect(steps.getAttribute("aria-pressed")).toBe("false");
    expect(commitsButton.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.queryByText("beta added")).toBeNull();

    // Commits is exclusive with One at a time.
    fireEvent.click(commitsButton);
    expect(useUIStore.getState().diffMode).toBe("commits");
    expect(commitsButton.getAttribute("aria-pressed")).toBe("true");
    expect(one.getAttribute("aria-pressed")).toBe("false");
    expect(steps.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("commit added")).toBeDefined();
    expect(screen.getByText("alpha added")).toBeDefined();

    // Selecting One at a time deselects Commits and returns to Files.
    fireEvent.click(one);
    expect(useUIStore.getState().diffMode).toBe("files");
    expect(one.getAttribute("aria-pressed")).toBe("true");
    expect(commitsButton.getAttribute("aria-pressed")).toBe("false");
    expect(steps.getAttribute("aria-pressed")).toBe("false");
    expect(within(dialog).getByLabelText("Filter files")).toBeDefined();
    expect(screen.queryByText("commit added")).toBeNull();
    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.queryByText("beta added")).toBeNull();

    // Steps is exclusive with Commits and with One at a time.
    fireEvent.click(steps);
    expect(useUIStore.getState().diffMode).toBe("path");
    expect(steps.getAttribute("aria-pressed")).toBe("true");
    expect(one.getAttribute("aria-pressed")).toBe("false");
    expect(commitsButton.getAttribute("aria-pressed")).toBe("false");
    expect(within(dialog).getByLabelText("Filter steps")).toBeDefined();
    expect(screen.getByText("alpha added")).toBeDefined();

    // Steps -> Commits swaps directly.
    fireEvent.click(commitsButton);
    expect(useUIStore.getState().diffMode).toBe("commits");
    expect(commitsButton.getAttribute("aria-pressed")).toBe("true");
    expect(steps.getAttribute("aria-pressed")).toBe("false");
    expect(one.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("commit added")).toBeDefined();

    // Selecting One at a time deselects Steps too.
    fireEvent.click(steps);
    expect(useUIStore.getState().diffMode).toBe("path");
    expect(steps.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(one);
    expect(useUIStore.getState().diffMode).toBe("files");
    expect(one.getAttribute("aria-pressed")).toBe("true");
    expect(steps.getAttribute("aria-pressed")).toBe("false");
    expect(commitsButton.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("alpha added")).toBeDefined();
    expect(screen.queryByText("beta added")).toBeNull();
  });
  test("Commits mode strip shows the active commit's counts, not PR totals", () => {
    const sha = "a".repeat(40);
    const commitFile = makeFile({
      path: "src/c.ts",
      additions: 3,
      deletions: 2,
    });
    const commits = makeCommitsController({
      commits: [makeCommit({ sha })],
      activeSHA: sha,
      diff: makeCommitDiff(sha, [commitFile]),
    });
    renderDiff({ commits, mode: "commits" });

    const facts = screen.getByText("3 commits").closest("p");
    expect(facts?.textContent).toContain("1 file");
    expect(facts?.textContent).toContain("+3");
    expect(facts?.textContent).toContain("−2");
    expect(facts?.textContent).not.toContain("+12");
    expect(facts?.textContent).not.toContain("−4");
  });

  test("Commits mode strip hides diff facts until the active commit diff loads", () => {
    const sha = "a".repeat(40);
    const commits = makeCommitsController({
      commits: [makeCommit({ sha })],
      activeSHA: sha,
      diff: undefined,
      diffLoading: true,
    });
    renderDiff({ commits, mode: "commits" });

    const facts = screen.getByText("3 commits").closest("p");
    expect(facts?.textContent).not.toContain("file");
    expect(facts?.textContent).not.toContain("+12");
    expect(facts?.textContent).not.toContain("−4");
  });

  test("Commits popover filters by title and short SHA, selects with Enter, and marks truncation", () => {
    const shaA = "a".repeat(40);
    const shaB = "b".repeat(40);
    const shaC = "c".repeat(40);
    const selectCommit = mock(() => {});
    const commits = makeCommitsController({
      commits: [
        makeCommit({ sha: shaA, title: "Add checkout" }),
        makeCommit({ sha: shaB, title: "Fix payment" }),
        makeCommit({ sha: shaC, title: "Update docs" }),
      ],
      activeSHA: shaA,
      diff: makeCommitDiff(shaA, [fileA()]),
      truncated: true,
      selectCommit,
    });
    renderDiff({ commits, mode: "commits" });
    fireEvent.click(screen.getByRole("button", { name: /^Commits/ }));
    let dialog = screen.getByRole("dialog", { name: "Diff files" });
    expect(within(dialog).getByText("3 commits")).toBeDefined();
    expect(within(dialog).getByText("· truncated")).toBeDefined();
    const input = within(dialog).getByLabelText("Filter commits");

    fireEvent.change(input, { target: { value: "payment" } });
    expect(within(dialog).queryByText("Add checkout")).toBeNull();
    expect(within(dialog).getByText("Fix payment")).toBeDefined();
    expect(within(dialog).getByText("1 of 3 commits")).toBeDefined();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("dialog", { name: "Diff files" })).toBeNull();
    expect(selectCommit).toHaveBeenCalledWith(shaB);

    fireEvent.click(screen.getByRole("button", { name: /^Commits/ }));
    dialog = screen.getByRole("dialog", { name: "Diff files" });
    const secondInput = within(dialog).getByLabelText("Filter commits");
    fireEvent.change(secondInput, { target: { value: shaC.slice(0, 7) } });
    expect(within(dialog).getByText("Update docs")).toBeDefined();
    expect(within(dialog).queryByText("Add checkout")).toBeNull();
    expect(within(dialog).getByText("1 of 3 commits")).toBeDefined();
    fireEvent.keyDown(secondInput, { key: "Enter" });
    expect(selectCommit).toHaveBeenLastCalledWith(shaC);

    fireEvent.click(screen.getByRole("button", { name: /^Commits/ }));
    dialog = screen.getByRole("dialog", { name: "Diff files" });
    const thirdInput = within(dialog).getByLabelText("Filter commits");
    fireEvent.change(thirdInput, { target: { value: "zzz" } });
    expect(within(dialog).getByText("No commits match.")).toBeDefined();
    expect(within(dialog).getByText("0 of 3 commits")).toBeDefined();
    fireEvent.keyDown(thirdInput, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Diff files" })).toBeDefined();
  });

  test("Commits popover matches a pasted full SHA", () => {
    const shaA = "a".repeat(40);
    const shaB = "b".repeat(40);
    const commits = makeCommitsController({
      commits: [
        makeCommit({ sha: shaA, title: "Add checkout" }),
        makeCommit({ sha: shaB, title: "Fix payment" }),
      ],
      activeSHA: shaA,
      diff: makeCommitDiff(shaA, [fileA()]),
    });
    renderDiff({ commits, mode: "commits" });
    fireEvent.click(screen.getByRole("button", { name: /^Commits/ }));
    const dialog = screen.getByRole("dialog", { name: "Diff files" });
    const input = within(dialog).getByLabelText("Filter commits");

    fireEvent.change(input, { target: { value: shaB } });
    expect(within(dialog).getByText("Fix payment")).toBeDefined();
    expect(within(dialog).queryByText("Add checkout")).toBeNull();
    expect(within(dialog).getByText("1 of 2 commits")).toBeDefined();
  });

  test("a conversation comment jump leaves Commits mode and lands on the head thread", async () => {
    const scrollIntoView = mock(() => {});
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const sha = "a".repeat(40);
      const commits = makeCommitsController({
        commits: [makeCommit({ sha })],
        activeSHA: sha,
        diff: makeCommitDiff(sha, [fileA()]),
      });
      const comments = makeCommentsController({
        comments: [
          makeInlineComment({
            id: 77,
            body: "Published body.",
            commitID: headSHA,
            path: "src/b.ts",
            line: 2,
          }),
        ],
      });
      const view = renderDiff({ commits, comments, mode: "commits" });
      expect(useUIStore.getState().diffMode).toBe("commits");
      expect(screen.queryByText("Published body.")).toBeNull();

      view.rerender(
        diffElement({
          commits,
          comments,
          focusTarget: {
            path: "src/b.ts",
            line: 2,
            commentID: 77,
            token: 1,
          },
        }),
      );

      await waitFor(() => expect(useUIStore.getState().diffMode).toBe("files"));
      expect(screen.getByText("Published body.")).toBeDefined();
      expect(document.querySelector("[data-comment-id='77']")).not.toBeNull();
      await waitFor(() =>
        expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" }),
      );
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
