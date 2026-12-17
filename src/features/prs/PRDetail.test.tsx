import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import * as actualApi from "../../lib/api";
import type { ActionResponse, PRCommentsResponse } from "../../lib/types";
import { useUIStore } from "../../stores/ui";
import {
  makeCommit,
  makeCommitDiff,
  makeConfig,
  makeDiffResponse,
  makeFile,
  makeHunk,
  makeInlineComment,
  makeLine,
  makePR,
} from "../../test/fixtures";
import { renderWithQuery } from "../../test/render";

const pr = makePR({
  title: "Add checkout flow",
  description: "Checkout body copy.\n\nSecond paragraph.",
  comments: [
    {
      author: "octocat",
      body: "Please add tests.",
      createdAt: "2026-06-15T11:00:00Z",
      kind: "comment",
    },
  ],
});

const diff = makeDiffResponse(
  [
    makeFile({
      path: "src/app.ts",
      hunks: [
        makeHunk({
          header: "@@ -1,2 +1,2 @@",
          lines: [
            makeLine({
              kind: "context",
              oldNumber: 1,
              newNumber: 1,
              text: "context",
            }),
            makeLine({ kind: "add", newNumber: 2, text: "added line" }),
          ],
        }),
      ],
    }),
  ],
  {
    walkthrough: {
      steps: [
        {
          id: "step-1",
          title: "Add the checkout line",
          additions: 1,
          deletions: 0,
          files: [{ path: "src/app.ts", hunks: [0] }],
        },
      ],
    },
  },
);

const reviewAction = {
  id: "review-1",
  kind: "review" as const,
  label: "Review",
};
const explainAction = {
  id: "explain-1",
  kind: "explain" as const,
  label: "Explain",
};

const reviewArtifact: ActionResponse = {
  artifact: {
    action: "review",
    createdAt: "2026-06-15T12:00:00Z",
    markdown: "",
    model: "haiku",
    promptVersion: "1",
    sha: pr.headSHA,
    usage: { inputTokens: 1, outputTokens: 1, totalCostUsd: 0.1 },
    review: {
      findings: [
        {
          id: "finding-1",
          anchored: true,
          category: "risk",
          claim: "The early return skips commit.",
          file: "src/app.ts",
          line: 2,
          severity: "blocking",
          suggestion: "Commit before returning.",
          title: "Skipped commit",
        },
      ],
      verdict: { safeToMerge: false, summary: "One blocking finding." },
    },
  },
};

const getConfig = mock(async () => makeConfig());
const getPR = mock(async () => ({ pr }));
const getPRDiff = mock(async () => diff);
const getPRCommits = mock(async () => ({
  headSHA: pr.headSHA,
  commits: [] as ReturnType<typeof makeCommit>[],
}));
const getPRCommitDiff = mock(async ({ sha }: { sha: string }) =>
  makeCommitDiff(sha, []),
);
const getAction = mock(async (): Promise<ActionResponse | null> => null);
const getPRComments = mock(async (): Promise<PRCommentsResponse> => ({
  comments: [],
}));
const mergePR = mock(async () => ({ ok: true }));

mock.module("../../lib/api", () => ({
  ...actualApi,
  getConfig,
  getPR,
  getPRDiff,
  getPRCommits,
  getPRCommitDiff,
  getAction,
  getPRComments,
  mergePR,
}));

// `mock.module` must run before the component module is evaluated, and static
// imports hoist above it; this test intentionally exercises that boundary.
const { PRDetail } = await import("./PRDetail");

const initialUIState = useUIStore.getState();

beforeEach(() => {
  useUIStore.setState(
    {
      ...initialUIState,
      selectedPR: "acme/web#42",
      detailOpen: true,
    },
    true,
  );
  getConfig.mockClear();
  getPR.mockClear();
  getPRDiff.mockClear();
  getPRCommits.mockClear();
  getPRCommitDiff.mockClear();
  getAction.mockClear();
  getPRComments.mockClear();
  mergePR.mockClear();
  getConfig.mockImplementation(async () => makeConfig());
  getPR.mockImplementation(async () => ({ pr }));
  getPRDiff.mockImplementation(async () => diff);
  getPRCommits.mockImplementation(async () => ({
    headSHA: pr.headSHA,
    commits: [],
  }));
  getPRCommitDiff.mockImplementation(async ({ sha }: { sha: string }) =>
    makeCommitDiff(sha, []),
  );
  getAction.mockImplementation(async () => null);
  getPRComments.mockImplementation(async () => ({ comments: [] }));
});

afterAll(() => {
  mock.module("../../lib/api", () => actualApi);
});

async function renderDetail() {
  const result = renderWithQuery(<PRDetail repo="acme/web" number={42} />);
  await screen.findByText("added line");
  return result;
}

/** Replace `scrollIntoView` and record the element each jump centres. */
function spyScrollIntoView() {
  const calls: { options?: ScrollIntoViewOptions; target: Element }[] = [];
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (
    this: Element,
    options?: boolean | ScrollIntoViewOptions,
  ) {
    calls.push({
      options: typeof options === "object" ? options : undefined,
      target: this,
    });
  };
  return {
    calls,
    restore: () => {
      Element.prototype.scrollIntoView = original;
    },
  };
}

describe("PRDetail document", () => {
  test("is one screen: bar, Context, strip, diff, and no repeated title", async () => {
    await renderDetail();

    expect(screen.queryByText("Add checkout flow")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(
      screen.getAllByText("acme/web", { exact: false }).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Context/ })).toBeDefined();
    expect(screen.getByText("2 files")).toBeDefined();
    expect(await screen.findByText("added line")).toBeDefined();
    expect(screen.getByRole("button", { name: "Start review" })).toBeDefined();
  });

  test("Commits mode loads the list only on entry and the diff only for the active SHA", async () => {
    const firstSHA = "a".repeat(40);
    const secondSHA = "b".repeat(40);
    getPRCommits.mockImplementation(async () => ({
      headSHA: pr.headSHA,
      commits: [
        makeCommit({ sha: firstSHA, title: "First commit" }),
        makeCommit({ sha: secondSHA, title: "Second commit" }),
      ],
    }));
    getPRCommitDiff.mockImplementation(async ({ sha }: { sha: string }) =>
      makeCommitDiff(sha, [
        makeFile({
          path: "src/commit.ts",
          hunks: [
            makeHunk({
              header: "@@ -1,1 +1,2 @@",
              lines: [
                makeLine({
                  kind: "add",
                  newNumber: 2,
                  text: `change from ${sha.slice(0, 7)}`,
                }),
              ],
            }),
          ],
        }),
      ]),
    );
    await renderDetail();

    expect(getPRCommits).not.toHaveBeenCalled();
    expect(getPRCommitDiff).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Files/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Diff files" })).getByRole(
        "button",
        { name: "Commits" },
      ),
    );

    expect(await screen.findByText("change from aaaaaaa")).toBeDefined();
    expect(getPRCommits).toHaveBeenCalledTimes(1);
    expect(getPRCommitDiff).toHaveBeenCalledTimes(1);
    expect(getPRCommitDiff).toHaveBeenCalledWith({
      repo: "acme/web",
      number: 42,
      sha: firstSHA,
    });

    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Diff files" })).getByRole(
        "button",
        { name: /Second commit/ },
      ),
    );

    expect(await screen.findByText("change from bbbbbbb")).toBeDefined();
    expect(getPRCommitDiff.mock.calls.map(([input]) => input.sha)).toEqual([
      firstSHA,
      secondSHA,
    ]);
    expect(getPRCommits).toHaveBeenCalledTimes(1);
  });

  test("a head move in Commits mode keeps Commits instead of replaying an old finding jump", async () => {
    getConfig.mockImplementation(async () =>
      makeConfig({ actions: [reviewAction] }),
    );
    getAction.mockImplementation(async () => reviewArtifact);
    const movedSHA = "fedcba9876543";
    const movedPR = { ...pr, headSHA: movedSHA };
    const movedFile = makeFile({
      path: "src/moved.ts",
      hunks: [
        makeHunk({
          header: "@@ -1,1 +1,2 @@",
          lines: [makeLine({ kind: "add", newNumber: 2, text: "moved line" })],
        }),
      ],
    });
    const movedDiff = makeDiffResponse([movedFile], { headSHA: movedSHA });
    let currentPR = pr;
    getPR.mockImplementation(async () => ({ pr: currentPR }));
    getPRDiff.mockImplementation(async () =>
      currentPR.headSHA === pr.headSHA ? diff : movedDiff,
    );
    getPRCommits.mockImplementation(async () => ({
      headSHA: currentPR.headSHA,
      commits: [makeCommit({ sha: currentPR.headSHA, title: "Current head" })],
    }));
    getPRCommitDiff.mockImplementation(async ({ sha }: { sha: string }) =>
      makeCommitDiff(sha, [
        makeFile({
          path: "src/commit.ts",
          hunks: [
            makeHunk({
              header: "@@ -1,1 +1,2 @@",
              lines: [
                makeLine({
                  kind: "add",
                  newNumber: 2,
                  text: `change from ${sha.slice(0, 7)}`,
                }),
              ],
            }),
          ],
        }),
      ]),
    );
    const { client } = await renderDetail();

    fireEvent.click(await screen.findByTitle("src/app.ts:2 · Skipped commit"));
    fireEvent.click(screen.getByRole("button", { name: /^Files/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Diff files" })).getByRole(
        "button",
        { name: "Commits" },
      ),
    );
    expect(
      await screen.findByText(`change from ${pr.headSHA.slice(0, 7)}`),
    ).toBeDefined();
    expect(useUIStore.getState().diffMode).toBe("commits");

    currentPR = movedPR;
    await act(() =>
      client.invalidateQueries({ queryKey: ["pr", "acme/web", 42] }),
    );

    expect(
      await screen.findByText(`change from ${movedSHA.slice(0, 7)}`),
    ).toBeDefined();
    expect(useUIStore.getState().diffMode).toBe("commits");
  });

  test("Context starts collapsed, expands in place and closes first on Escape", async () => {
    useUIStore.setState({ detailFullscreen: true });
    await renderDetail();
    const context = screen.getByRole("button", { name: /Context/ });
    expect(context.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(context);
    expect(context.getAttribute("aria-expanded")).toBe("true");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(context.getAttribute("aria-expanded")).toBe("false");
    expect(useUIStore.getState().detailFullscreen).toBe(true);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUIStore.getState().detailFullscreen).toBe(false);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUIStore.getState().detailOpen).toBe(false);
  });

  test("a finding index row jumps to that finding's thread in the diff", async () => {
    getConfig.mockImplementation(async () =>
      makeConfig({ actions: [reviewAction] }),
    );
    getAction.mockImplementation(async () => reviewArtifact);
    const scroll = spyScrollIntoView();
    try {
      await renderDetail();

      fireEvent.click(
        await screen.findByTitle("src/app.ts:2 · Skipped commit"),
      );

      await waitFor(() => {
        const jump = scroll.calls.find(
          (call) => call.target.getAttribute("data-finding-id") === "finding-1",
        );
        expect(jump?.options).toEqual({ block: "center" });
      });
    } finally {
      scroll.restore();
    }
  });

  test("a published finding's jump reveals hidden inline comments", async () => {
    getConfig.mockImplementation(async () =>
      makeConfig({ actions: [reviewAction] }),
    );
    getAction.mockImplementation(async () => reviewArtifact);
    getPRComments.mockImplementation(async () => ({
      comments: [
        makeInlineComment({
          id: 77,
          body: "Published finding body.",
          commitID: pr.headSHA,
          findingID: "finding-1",
          line: 2,
          path: "src/app.ts",
          pending: true,
        }),
      ],
    }));
    useUIStore.setState({ showDiffComments: false });
    const scroll = spyScrollIntoView();
    try {
      await renderDetail();

      // The comment owns the line, so only the review bar still names the
      // finding until the comments load.
      await waitFor(() =>
        expect(screen.getAllByText("Skipped commit")).toHaveLength(1),
      );
      expect(document.querySelector("[data-comment-id='77']")).toBeNull();

      fireEvent.click(
        await screen.findByTitle("src/app.ts:2 · Skipped commit"),
      );

      await waitFor(() =>
        expect(document.querySelector("[data-comment-id='77']")).not.toBeNull(),
      );
      expect(useUIStore.getState().showDiffComments).toBe(true);
      await waitFor(() => {
        const jump = scroll.calls.find(
          (call) => call.target.getAttribute("data-comment-id") === "77",
        );
        expect(jump?.options).toEqual({ block: "center" });
      });
    } finally {
      scroll.restore();
    }
  });

  test("findings render as threads on their line as well as in the bar", async () => {
    getConfig.mockImplementation(async () =>
      makeConfig({ actions: [reviewAction] }),
    );
    getAction.mockImplementation(async () => reviewArtifact);
    await renderDetail();

    await waitFor(() =>
      expect(
        screen.getAllByText("Skipped commit").length,
      ).toBeGreaterThanOrEqual(2),
    );
    expect(screen.getByText("The early return skips commit.")).toBeDefined();
  });

  test("a stale artifact says so and does not anchor findings", async () => {
    getConfig.mockImplementation(async () =>
      makeConfig({ actions: [reviewAction] }),
    );
    getAction.mockImplementation(async () => ({
      artifact: {
        ...reviewArtifact.artifact!,
        sha: "0000000000000",
      },
    }));
    await renderDetail();

    expect(
      await screen.findByText(/This review is from an older commit/),
    ).toBeDefined();
    expect(screen.queryByText("Skipped commit")).toBeNull();
  });

  test("review submission mounts at the top of the bar and Escape closes it first", async () => {
    await renderDetail();
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Request changes/ }));

    expect(screen.getByLabelText("Review comment")).toBeDefined();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByLabelText("Review comment")).toBeNull();
    expect(useUIStore.getState().detailOpen).toBe(true);
  });

  test("unavailable review explains repoPaths and disables the action", async () => {
    getConfig.mockImplementation(async () =>
      makeConfig({
        actions: [reviewAction],
        repos: [
          {
            owner: "acme",
            name: "web",
            actions: true,
            review: { available: false, reason: "No local clone." },
          },
        ],
      }),
    );
    await renderDetail();

    expect(
      await screen.findByText(/Automatic review needs a local clone/),
    ).toBeDefined();
    expect(screen.getByText(/No local clone/)).toBeDefined();
    const start = screen.getByRole("button", { name: "Start review" });
    expect(start.hasAttribute("disabled")).toBe(true);
  });

  test("explain is in the bar when configured", async () => {
    getConfig.mockImplementation(async () =>
      makeConfig({ actions: [explainAction] }),
    );
    await renderDetail();

    expect(
      await screen.findByRole("button", { name: "Explain this PR" }),
    ).toBeDefined();
  });
});

describe("PRDetail receipts and errors", () => {
  test("a merged PR opens as its receipt and never loads a diff", async () => {
    getPR.mockImplementation(async () => ({
      pr: makePR({
        state: "merged",
        mergedAt: "2026-06-15T12:00:00Z",
        mergedBy: "octocat",
        mergeCommitSHA: "9f3c2abffee12",
      }),
    }));
    renderWithQuery(<PRDetail repo="acme/web" number={42} />);

    expect(await screen.findByText(/Merged into/)).toBeDefined();
    expect(screen.getByText("Merge commit")).toBeDefined();
    expect(screen.queryByLabelText("Review bar")).toBeNull();
    expect(getPRDiff).not.toHaveBeenCalled();
  });

  test("a closed PR keeps the receipt but drops the merge rows", async () => {
    getPR.mockImplementation(async () => ({
      pr: makePR({ state: "closed", isDraft: false }),
    }));
    renderWithQuery(<PRDetail repo="acme/web" number={42} />);

    expect(await screen.findByText("Closed without merging")).toBeDefined();
    expect(screen.queryByText("Merge commit")).toBeNull();
    expect(screen.queryByLabelText("Review bar")).toBeNull();
  });

  test("a failed PR load offers a retry", async () => {
    getPR.mockImplementation(async () => {
      throw new Error("GitHub is unavailable");
    });
    renderWithQuery(<PRDetail repo="acme/web" number={42} />);

    expect(
      await screen.findByText("Can’t load this pull request"),
    ).toBeDefined();
    expect(screen.getByText("GitHub is unavailable")).toBeDefined();

    getPR.mockImplementation(async () => ({ pr }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("added line")).toBeDefined();
  });

  test("never caches a diff under a head it does not describe", async () => {
    const movedSHA = "fedcba9876543";
    const movedPR = { ...pr, headSHA: movedSHA };
    const movedDiff = makeDiffResponse([makeFile({ path: "src/moved.ts" })], {
      headSHA: movedSHA,
    });
    let detailCalls = 0;
    getPR.mockImplementation(async () => {
      detailCalls += 1;
      return { pr: detailCalls === 1 ? pr : movedPR };
    });
    getPRDiff.mockImplementation(async () => movedDiff);

    const { client } = renderWithQuery(
      <PRDetail repo="acme/web" number={42} />,
    );
    expect(await screen.findByText(/moved\.ts/)).toBeDefined();

    await waitFor(() =>
      expect(
        client.getQueryData(["pr-diff", "acme/web", 42, movedSHA]),
      ).toBeDefined(),
    );
    expect(
      client.getQueryData(["pr-diff", "acme/web", 42, pr.headSHA]),
    ).toBeUndefined();
    expect(detailCalls).toBeGreaterThanOrEqual(2);
  });
});

describe("PRDetail Manage", () => {
  test("squash merge runs from Manage and lands on the receipt", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    const mergedPR = makePR({
      ...myPR,
      state: "merged",
      mergedAt: "2026-06-15T12:00:00Z",
      mergedBy: "viewer",
      mergeCommitSHA: "9f3c2abffee12",
    });
    let merged = false;
    getPR.mockImplementation(async () => ({ pr: merged ? mergedPR : myPR }));
    useUIStore.setState({ detailFullscreen: true });
    await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
    const confirm = screen.getByLabelText("Confirm squash merge");
    mergePR.mockImplementation(async () => {
      merged = true;
      return { ok: true };
    });
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Squash merge" }),
    );

    await waitFor(() => expect(mergePR).toHaveBeenCalled());
    expect(await screen.findByText(/Merged into/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
    expect(screen.getByText("9f3c2ab")).toBeDefined();
    expect(useUIStore.getState().selectedPR).toBe("acme/web#42");
    expect(useUIStore.getState().detailOpen).toBe(true);
  });

  test("drops open review and confirmation controls when the PR is merged", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    const mergedPR = makePR({
      ...myPR,
      state: "merged",
      mergedAt: "2026-06-15T12:00:00Z",
      mergedBy: "viewer",
      mergeCommitSHA: "9f3c2abffee12",
    });
    let merged = false;
    getPR.mockImplementation(async () => ({ pr: merged ? mergedPR : myPR }));
    const { client } = await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Request changes/ }));
    expect(screen.getByLabelText("Review comment")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Close pull request" }),
    );
    expect(screen.getByLabelText("Confirm close pull request")).toBeDefined();

    merged = true;
    await act(() =>
      client.invalidateQueries({ queryKey: ["pr", "acme/web", 42] }),
    );

    expect(await screen.findByText(/Merged into/)).toBeDefined();
    expect(screen.queryByLabelText("Review comment")).toBeNull();
    expect(screen.queryByLabelText("Confirm close pull request")).toBeNull();

    // Nothing hidden is left consuming Escape; it closes the detail.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUIStore.getState().detailOpen).toBe(false);
  });
});
