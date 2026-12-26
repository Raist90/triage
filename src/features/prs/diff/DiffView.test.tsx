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
  makeFile,
  makeHunk,
  makeInlineComment,
  makeLine,
  makePR,
} from "../../../test/fixtures";
import type { DiffCommentsController } from "./useDiffComments";
import { ReviewFindingsContext } from "./ReviewFindingsContext";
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

function getDiffPane(): HTMLElement {
  const section = document.querySelector("section[data-diff-file]");
  if (!section?.parentElement?.parentElement) {
    throw new Error("diff pane not mounted");
  }
  return section.parentElement.parentElement as HTMLElement;
}

/** A scrollable pane whose targets move with its own scroll offset. */
function mockScrollPane(
  pane: HTMLElement,
  rects: { element: Element; top: () => number }[],
  initial = 0,
) {
  let scrollTop = initial;
  const set = (value: number) => {
    scrollTop = value;
  };
  Object.defineProperty(pane, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set,
  });
  Object.defineProperty(pane, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ top: 0 }),
  });
  for (const { element, top } of rects) {
    Object.defineProperty(element, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ top: top(), bottom: top() + 100 }),
    });
  }
  return {
    get scrollTop() {
      return scrollTop;
    },
    move: set,
  };
}

function renderDiff(
  overrides: {
    files?: DiffFile[];
    canComment?: boolean;
    focusTarget?: { path: string; line?: number; token: number };
    comments?: DiffCommentsController;
    walkthrough?: Walkthrough;
    mode?: "files" | "path";
  } = {},
) {
  const files = overrides.files ?? [fileA(), fileB()];
  if (overrides.mode) {
    act(() => useUIStore.setState({ diffMode: overrides.mode }));
  }
  return render(
    <DiffView
      pr={makePR({ headSHA })}
      files={files}
      walkthrough={overrides.walkthrough}
      comments={overrides.comments ?? makeCommentsController()}
      headSHA={headSHA}
      canComment={overrides.canComment ?? false}
      viewerLogin="viewer"
      focusTarget={overrides.focusTarget}
    />,
  );
}

function openFiles() {
  fireEvent.click(screen.getByRole("button", { name: /^Files/ }));
  return screen.getByRole("dialog", { name: "Diff options and files" });
}

describe("DiffView", () => {
  test("the strip shows line totals without Overview metadata", () => {
    renderDiff();
    expect(screen.queryByText("2 files")).toBeNull();
    expect(screen.getByText("+12")).toBeDefined();
    expect(screen.getByText("−4")).toBeDefined();
    expect(screen.queryByText("3 commits")).toBeNull();
    expect(screen.queryByText("Checks passing")).toBeNull();
    expect(screen.queryByText("abc1234")).toBeNull();
  });

  test("the strip has one Files trigger and moves the view toggles into its popover", () => {
    renderDiff();
    expect(screen.getByRole("button", { name: /^Files/ })).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Hide inline comments" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Strip code comments" }),
    ).toBeNull();

    const dialog = openFiles();
    expect(
      within(dialog).getByRole("button", { name: "Comments" }),
    ).toBeDefined();
    expect(
      within(dialog).getByRole("button", { name: "Code comments off" }),
    ).toBeDefined();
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

    const dialog = screen.getByRole("dialog", {
      name: "Diff options and files",
    });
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
                  category: "correctness",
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
                  category: "correctness",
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
    const dialog = openFiles();

    fireEvent.click(within(dialog).getByRole("button", { name: "Comments" }));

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
    const dialog = openFiles();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Code comments off" }),
    );

    expect(screen.queryByText("// hidden note")).toBeNull();
    expect(screen.getByText("const kept = 1;")).toBeDefined();
    const row = document.querySelector('[data-comment-hidden="true"]');
    expect(row).not.toBeNull();
    expect(row!.textContent).toContain("1");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Code comments off" }),
    );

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
                category: "correctness",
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

  test("low-focus files can be hidden from the popover", () => {
    const a = fileA();
    a.review = { band: "low", score: 10 };
    const b = fileB();
    b.review = { band: "high", score: 90 };
    renderDiff({ files: [a, b] });
    const dialog = openFiles();

    fireEvent.click(within(dialog).getByRole("button", { name: /Low focus/ }));

    expect(within(dialog).queryByText("a.ts")).toBeNull();
    expect(within(dialog).getByText("1 of 2 files")).toBeDefined();
  });

  test("the sort choice is a radio group in the popover", () => {
    const a = fileA();
    a.review = { band: "low", score: 10 };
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
    a.review = { band: "low", score: 10 };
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

  test("leaving focus mode mounts patches based on fresh intersections", () => {
    type Entry = Pick<IntersectionObserverEntry, "target" | "isIntersecting">;
    class ControlledObserver {
      observe = mock<(target: Element) => void>();
      unobserve = mock();
      disconnect = mock();

      constructor(readonly notify: (entries: Entry[]) => void) {
        observers.push(this);
      }
    }
    const observers: ControlledObserver[] = [];
    const originalObserver = globalThis.IntersectionObserver;
    Object.defineProperty(globalThis, "IntersectionObserver", {
      value: ControlledObserver,
    });

    try {
      const { unmount } = renderDiff();
      try {
        const beta = screen.getByText("b.ts").closest("section")!;
        const [collapsedObserver] = observers;
        expect(
          collapsedObserver.observe.mock.calls.some(
            ([target]) => target === beta,
          ),
        ).toBe(true);
        act(() =>
          collapsedObserver.notify([{ target: beta, isIntersecting: true }]),
        );

        const dialog = openFiles();
        fireEvent.click(
          within(dialog).getByRole("button", { name: "One at a time" }),
        );

        expect(
          within(beta).getByRole("button", { expanded: true }),
        ).toBeDefined();
        expect(screen.getByText("alpha added")).toBeDefined();
        expect(screen.queryByText("beta added")).toBeNull();
        expect(collapsedObserver.disconnect).toHaveBeenCalledTimes(1);
        const expandedObserver = observers[1];
        expect(
          expandedObserver.observe.mock.calls.some(
            ([target]) => target === beta,
          ),
        ).toBe(true);

        act(() =>
          expandedObserver.notify([{ target: beta, isIntersecting: false }]),
        );
        expect(screen.queryByText("beta added")).toBeNull();

        act(() =>
          expandedObserver.notify([{ target: beta, isIntersecting: true }]),
        );
        expect(screen.getByText("beta added")).toBeDefined();
      } finally {
        unmount();
      }
    } finally {
      Object.defineProperty(globalThis, "IntersectionObserver", {
        value: originalObserver,
      });
    }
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

    expect(
      screen.queryByRole("dialog", { name: "Diff options and files" }),
    ).toBeNull();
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

    dialog = screen.getByRole("dialog", { name: "Diff options and files" });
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

    expect(
      screen.queryByRole("dialog", { name: "Diff options and files" }),
    ).toBeNull();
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

    expect(
      screen.getByRole("dialog", { name: "Diff options and files" }),
    ).toBeDefined();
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

    expect(
      screen.getByRole("dialog", { name: "Diff options and files" }),
    ).toBeDefined();
    expect((input as HTMLInputElement).value).toBe("");
    expect(onWindowKeyDown).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Escape" });
    window.removeEventListener("keydown", onWindowKeyDown);

    expect(
      screen.queryByRole("dialog", { name: "Diff options and files" }),
    ).toBeNull();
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

    const pane = screen.getByText("a added").closest("section")!.parentElement!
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
});

test("hidden diff suspends shortcuts and only consumes fresh jump tokens when visible", () => {
  const files = [fileA(), fileB()];
  const view = (active: boolean, token: number) => (
    <DiffView
      active={active}
      pr={makePR()}
      files={files}
      comments={makeCommentsController()}
      headSHA={headSHA}
      canComment
      focusTarget={{ path: "src/b.ts", token }}
    />
  );
  const { rerender } = render(view(false, 1));
  const pane = getDiffPane();
  const target = document.querySelector('section[data-diff-file="src/b.ts:1"]');
  if (!target) throw new Error("target section missing");
  let targetTop = 300;
  const geometry = mockScrollPane(pane, [
    { element: target, top: () => targetTop - pane.scrollTop },
  ]);
  expect(fireEvent.keyDown(window, { key: "j" })).toBe(true);
  expect(fireEvent.keyDown(window, { key: "/" })).toBe(true);
  expect(geometry.scrollTop).toBe(0);
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(view(true, 1));
  expect(geometry.scrollTop).toBe(300);
  // Record the jump offset as the pane's saved scroll position.
  fireEvent.scroll(pane);
  openFiles();
  targetTop = 400;
  rerender(view(false, 1));
  rerender(view(true, 1));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(geometry.scrollTop).toBe(300);
  rerender(view(true, 2));
  expect(geometry.scrollTop).toBe(400);
});

test("selecting a file lands its header at the pane top and manual scroll resumes selection", async () => {
  renderDiff();
  const pane = getDiffPane();
  const a = document.querySelector('section[data-diff-file="src/a.ts:0"]');
  const b = document.querySelector('section[data-diff-file="src/b.ts:1"]');
  if (!a || !b) throw new Error("sections missing");
  const geometry = mockScrollPane(pane, [
    { element: a, top: () => 0 - pane.scrollTop },
    { element: b, top: () => 200 - pane.scrollTop },
  ]);
  const dialog = openFiles();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "One at a time" }),
  );
  fireEvent.click(within(dialog).getByRole("button", { name: /b\.ts/ }));

  expect(geometry.scrollTop).toBe(200);

  // The jump's own scroll event is ignored, then a manual scroll infers again.
  fireEvent.scroll(pane);
  await act(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => resolve(undefined));
      }),
  );
  geometry.move(0);
  fireEvent.scroll(pane);
  const filesDialog = openFiles();
  await waitFor(() =>
    expect(
      within(filesDialog)
        .getByRole("button", { name: /a\.ts/ })
        .getAttribute("aria-current"),
    ).toBe("location"),
  );
});

test("a hunk jump lands below the sticky file header", () => {
  const view = (token: number) => (
    <DiffView
      pr={makePR({ headSHA })}
      files={[fileA(), fileB()]}
      comments={makeCommentsController()}
      headSHA={headSHA}
      canComment={false}
      viewerLogin="viewer"
      focusTarget={{ path: "src/b.ts", line: 2, token }}
    />
  );
  const { rerender } = render(view(1));
  const pane = getDiffPane();
  const hunk = pane.querySelector('[data-diff-hunk="src/b.ts:1:0"]');
  if (!hunk) throw new Error("hunk missing");
  const geometry = mockScrollPane(pane, [{ element: hunk, top: () => 500 }]);

  rerender(view(2));

  expect(geometry.scrollTop).toBe(500 - 36);
});

test("a jump reveals only its filtered target and keeps the original filter preference", () => {
  useUIStore.setState({ hiddenFileKinds: ["test"] });
  const files: DiffFile[] = [
    fileA(),
    { ...fileB(), path: "src/b.test.ts", kinds: ["test"] },
    { ...fileB(), path: "src/c.test.ts", kinds: ["test"] },
  ];
  render(
    <DiffView
      pr={makePR()}
      files={files}
      comments={makeCommentsController()}
      headSHA={headSHA}
      canComment
      focusTarget={{ path: "src/b.test.ts", token: 1 }}
    />,
  );
  expect(screen.getByText("beta added")).toBeDefined();
  expect(screen.queryByText("c.test.ts")).toBeNull();
  expect(useUIStore.getState().hiddenFileKinds).toEqual(["test"]);
});
