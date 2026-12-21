import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import * as actualApi from "../../lib/api";
import type {
  ArtifactResponse,
  Checkpoint,
  PRDependenciesResponse,
  PRListResponse,
  ReviewDelta,
  PRCommentsResponse,
  PRDetailResponse,
} from "../../lib/types";
import { useUIStore } from "../../stores/ui";
import {
  makeConfig,
  makeDiffResponse,
  makeFile,
  makeHunk,
  makeInlineComment,
  makeLine,
  makePR,
} from "../../test/fixtures";
import { createTestQueryClient, renderWithQuery } from "../../test/render";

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

const reviewArtifact: ArtifactResponse = {
  artifact: {
    action: "review",
    origin: "mcp",
    signature: "Banana",
    createdAt: "2026-06-15T12:00:00Z",
    markdown: "",
    model: "",
    promptVersion: "",
    sha: pr.headSHA,
    usage: { inputTokens: 0, outputTokens: 0, totalCostUsd: 0 },
    review: {
      findings: [
        {
          id: "finding-1",
          anchored: true,
          category: "correctness",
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

const explainArtifact: ArtifactResponse = {
  artifact: {
    action: "explain",
    origin: "mcp",
    signature: "Banana",
    createdAt: "2026-06-15T12:00:00Z",
    markdown: "This PR adds a checkout line.",
    model: "",
    promptVersion: "",
    sha: pr.headSHA,
    usage: { inputTokens: 0, outputTokens: 0, totalCostUsd: 0 },
  },
};

const getConfig = mock(async () => makeConfig());
const getPR = mock(
  async (args: {
    repo: string;
    number: number;
    refresh?: boolean;
  }): Promise<PRDetailResponse> => {
    void args;
    return { pr, context: [], dependencies: [] };
  },
);
const getPRDiff = mock(async () => diff);
const getArtifact = mock(
  async (args: {
    repo: string;
    number: number;
    kind: "review" | "explain";
    refresh?: boolean;
  }): Promise<ArtifactResponse> => {
    void args;
    return {};
  },
);
const getPRComments = mock(async (): Promise<PRCommentsResponse> => ({
  comments: [],
}));
const ownerHead = "a".repeat(40);
const previousHead = "b".repeat(40);
const checkpoint: Checkpoint = {
  headSHA: ownerHead,
  baseBranch: "main",
  baseSHA: "",
  reviewedAt: "2026-06-15T12:00:00Z",
};
const saveReviewCheckpoint = mock(
  async (input: Parameters<typeof actualApi.saveReviewCheckpoint>[0]) => {
    void input;
    return checkpoint;
  },
);
const deleteReviewCheckpoint = mock(
  async (input: Parameters<typeof actualApi.deleteReviewCheckpoint>[0]) => {
    void input;
    return { status: "absent" as const };
  },
);
const getReviewDelta = mock(
  async (
    input: Parameters<typeof actualApi.getReviewDelta>[0],
  ): Promise<ReviewDelta> => ({
    from: input.from,
    to: input.to,
    commits: 0,
    reason: "GitHub did not provide a complete comparison.",
  }),
);
const mergePR = mock(async () => ({ ok: true }));
const addPRDependency = mock(
  async (
    input: Parameters<typeof actualApi.addPRDependency>[0],
  ): Promise<PRDependenciesResponse> => {
    void input;
    return { dependencies: [] };
  },
);
const removePRDependency = mock(
  async (
    input: Parameters<typeof actualApi.removePRDependency>[0],
  ): Promise<PRDependenciesResponse> => {
    void input;
    return { dependencies: [] };
  },
);

mock.module("../../lib/api", () => ({
  ...actualApi,
  getConfig,
  getPR,
  getPRDiff,
  getArtifact,
  getPRComments,
  mergePR,
  addPRDependency,
  removePRDependency,
  saveReviewCheckpoint,
  deleteReviewCheckpoint,
  getReviewDelta,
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
  getArtifact.mockClear();
  getPRComments.mockClear();
  mergePR.mockClear();
  addPRDependency.mockClear();
  removePRDependency.mockClear();
  saveReviewCheckpoint.mockClear();
  deleteReviewCheckpoint.mockClear();
  getReviewDelta.mockClear();
  getConfig.mockImplementation(async () => makeConfig());
  getPR.mockImplementation(async () => ({ pr, context: [], dependencies: [] }));
  getPRDiff.mockImplementation(async () => diff);
  getArtifact.mockImplementation(async () => ({}));
  getPRComments.mockImplementation(async () => ({ comments: [] }));
  addPRDependency.mockImplementation(async () => ({ dependencies: [] }));
  removePRDependency.mockImplementation(async () => ({ dependencies: [] }));
});

afterAll(() => {
  mock.module("../../lib/api", () => actualApi);
});

async function renderDetail() {
  const result = renderWithQuery(<PRDetail repo="acme/web" number={42} />);
  await screen.findByText("added line");
  return result;
}

function mockReviewArtifact(response: ArtifactResponse = reviewArtifact) {
  getArtifact.mockImplementation(async ({ kind }) =>
    kind === "review" ? response : {},
  );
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

describe("Owner review checkpoint", () => {
  const owned = { ...pr, headSHA: ownerHead, baseBranch: "main" };

  test("keeps the PR open after a failed save and advances within the active filters on success", async () => {
    const client = createTestQueryClient();
    const next = makePR({ number: 44, repo: "acme/web" });
    const filteredOut = makePR({ number: 43, repo: "acme/api" });
    const mine: PRListResponse = {
      viewer: { login: "viewer", name: "Viewer" },
      prs: [
        { ...owned, number: 42, updatedAt: "2026-06-16T12:00:00Z" },
        filteredOut,
        next,
      ],
      ownerSummaries: Object.fromEntries(
        ["acme/web#42", "acme/api#43", "acme/web#44"].map((key) => [
          key,
          { progress: { status: "absent" as const } },
        ]),
      ),
    };
    client.setQueryData(["prs", null, "mine"], mine);
    const ui = useUIStore.getState();
    useUIStore.setState({
      activeTabID: "mine",
      prFilters: { ...ui.prFilters, repos: ["acme/web"] },
    });
    getPR.mockImplementation(async () => ({
      pr: owned,
      context: [],
      dependencies: [],
      ownerCheckpoint: { status: "absent" },
    }));
    getPRDiff.mockImplementation(async () => ({ ...diff, headSHA: ownerHead }));
    saveReviewCheckpoint.mockRejectedValueOnce(
      new Error("The pull request changed."),
    );
    saveReviewCheckpoint.mockImplementation(async () => checkpoint);
    renderWithQuery(<PRDetail repo="acme/web" number={42} tabID="mine" />, {
      client,
    });
    await screen.findByText("added line");
    expect(saveReviewCheckpoint).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Review checkpoint options" }),
    );
    const mark = screen.getByRole("button", { name: "Mark reviewed and next" });
    fireEvent.click(mark);
    expect(await screen.findByText("The pull request changed.")).toBeDefined();
    fireEvent.keyDown(window, { key: "Escape", cancelable: true });
    await waitFor(() => {
      // Bun's assertion output can traverse the entire DOM if a node is
      // still present while the mutation state settles.
      expect(
        screen.queryByText("The pull request changed.")?.textContent,
      ).toBeUndefined();
      expect(
        screen.queryByRole("button", { name: "Mark reviewed and next" })
          ?.textContent,
      ).toBeUndefined();
    });
    expect(useUIStore.getState().selectedPR).toBe("acme/web#42");
    fireEvent.click(
      screen.getByRole("button", { name: "Review checkpoint options" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Mark reviewed and next" }),
    );
    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/web#44"),
    );
    expect(saveReviewCheckpoint).toHaveBeenLastCalledWith({
      repo: "acme/web",
      number: 42,
      revision: { headSHA: ownerHead, baseBranch: "main", baseSHA: "" },
    });
  });

  test("marks the current revision unreviewed and keeps the PR open", async () => {
    getPR.mockImplementation(async () => ({
      pr: owned,
      context: [],
      dependencies: [],
      ownerCheckpoint: deleteReviewCheckpoint.mock.calls.length
        ? { status: "absent" }
        : { status: "current", checkpoint },
    }));
    getPRDiff.mockImplementation(async () => ({ ...diff, headSHA: ownerHead }));
    renderWithQuery(<PRDetail repo="acme/web" number={42} tabID="mine" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reviewed" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark unreviewed" }));
    expect(
      await screen.findByRole("button", { name: "Mark reviewed" }),
    ).toBeDefined();
    expect(deleteReviewCheckpoint).toHaveBeenCalledWith({
      repo: "acme/web",
      number: 42,
      revision: { headSHA: ownerHead, baseBranch: "main", baseSHA: "" },
    });
    expect(useUIStore.getState().selectedPR).toBe("acme/web#42");
  });

  test("falls back to the full diff when the comparison is incomplete", async () => {
    getPR.mockImplementation(async () => ({
      pr: owned,
      context: [],
      dependencies: [],
      ownerCheckpoint: {
        status: "superseded",
        checkpoint: { ...checkpoint, headSHA: previousHead },
      },
    }));
    getPRDiff.mockImplementation(async () => ({ ...diff, headSHA: ownerHead }));
    getReviewDelta.mockImplementation(async () => ({
      from: previousHead,
      to: ownerHead,
      commits: 0,
      reason: "GitHub did not provide a complete comparison.",
    }));
    renderWithQuery(<PRDetail repo="acme/web" number={42} />);
    expect(
      await screen.findByText(
        "GitHub did not provide a complete comparison. Showing the full PR diff.",
      ),
    ).toBeDefined();
    expect(await screen.findByText("added line")).toBeDefined();
    expect(
      (
        screen.getByRole("combobox", {
          name: "Diff scope",
        }) as HTMLSelectElement
      ).value,
    ).toBe("full");
  });

  test("keeps keyboard focus on the scope selector while the comparison loads", async () => {
    getPR.mockImplementation(async () => ({
      pr: owned,
      context: [],
      dependencies: [],
      ownerCheckpoint: {
        status: "superseded",
        checkpoint: { ...checkpoint, headSHA: previousHead },
      },
    }));
    getPRDiff.mockImplementation(async () => ({ ...diff, headSHA: ownerHead }));
    const comparison =
      Promise.withResolvers<Awaited<ReturnType<typeof getReviewDelta>>>();
    getReviewDelta.mockReturnValue(comparison.promise);
    renderWithQuery(<PRDetail repo="acme/web" number={42} />);
    const scope = () => screen.getByRole("combobox", { name: "Diff scope" });
    (await screen.findByRole("combobox", { name: "Diff scope" })).focus();
    fireEvent.change(scope(), { target: { value: "full" } });
    await screen.findByText("added line");
    expect(document.activeElement).toBe(scope());

    fireEvent.change(scope(), { target: { value: "delta" } });
    expect(screen.queryByText("added line")).toBeNull();
    expect(document.activeElement).toBe(scope());
    comparison.resolve({
      from: previousHead,
      to: ownerHead,
      commits: 1,
      diff: { ...diff, headSHA: ownerHead, baseSHA: "", baseBranch: "main" },
    });
    await screen.findByText("added line");
    expect(document.activeElement).toBe(scope());
  });

  test("opens the full diff when following a current finding from the delta", async () => {
    getPR.mockImplementation(async () => ({
      pr: owned,
      context: [],
      dependencies: [],
      ownerCheckpoint: {
        status: "superseded",
        checkpoint: { ...checkpoint, headSHA: previousHead },
      },
    }));
    getPRDiff.mockImplementation(async () => ({ ...diff, headSHA: ownerHead }));
    getReviewDelta.mockImplementation(async () => ({
      from: previousHead,
      to: ownerHead,
      commits: 1,
      diff: { ...diff, headSHA: ownerHead, baseSHA: "", baseBranch: "main" },
    }));
    mockReviewArtifact({
      ...reviewArtifact,
      artifact: { ...reviewArtifact.artifact!, sha: ownerHead },
    });
    const scroll = spyScrollIntoView();
    try {
      renderWithQuery(<PRDetail repo="acme/web" number={42} />);
      await screen.findByText("added line");
      expect(
        (
          screen.getByRole("combobox", {
            name: "Diff scope",
          }) as HTMLSelectElement
        ).value,
      ).toBe("delta");
      expect(
        document.querySelector('[data-finding-id="finding-1"]'),
      ).toBeNull();
      fireEvent.click(
        await screen.findByTitle("src/app.ts:2 · Skipped commit"),
      );
      await waitFor(() =>
        expect(
          scroll.calls.some(
            ({ target }) =>
              target.getAttribute("data-finding-id") === "finding-1",
          ),
        ).toBe(true),
      );
      expect(
        (
          screen.getByRole("combobox", {
            name: "Diff scope",
          }) as HTMLSelectElement
        ).value,
      ).toBe("full");
      expect(saveReviewCheckpoint).not.toHaveBeenCalled();
    } finally {
      scroll.restore();
    }
  });
});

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
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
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

  test("stored context entries render in the Context row even with an empty body", async () => {
    getPR.mockImplementation(async () => ({
      pr: makePR({ description: "" }),
      context: [
        {
          id: "C1",
          source: "linear",
          title: "Cache isolation between tenants",
          url: "https://linear.app/acme/issue/ENG-123",
          body: "Writes must include the tenant id.",
          createdAt: "2026-06-15T10:00:00Z",
        },
      ],
      dependencies: [],
    }));
    await renderDetail();

    expect(
      screen.getAllByText("Cache isolation between tenants").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("1 entry")).toBeDefined();
  });

  test("a finding index row jumps to that finding's thread in the diff", async () => {
    mockReviewArtifact();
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
    mockReviewArtifact();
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
    mockReviewArtifact();
    await renderDetail();

    await waitFor(() =>
      expect(
        screen.getAllByText("Skipped commit").length,
      ).toBeGreaterThanOrEqual(2),
    );
    expect(
      screen.getAllByText("The early return skips commit.").length,
    ).toBeGreaterThanOrEqual(1);
  });

  test("a stale review keeps its findings in an expandable commit entry", async () => {
    mockReviewArtifact({
      artifact: {
        ...reviewArtifact.artifact!,
        sha: "0000000000000",
      },
    });
    await renderDetail();

    expect(
      await screen.findByText(/This review is from an older commit/),
    ).toBeDefined();
    const commit = screen.getByText("0000000").closest("details")!;
    expect(commit.open).toBe(false);
    expect(within(commit).getByText("Skipped commit")).toBeDefined();
    expect(
      within(commit).getByText("The early return skips commit."),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: /Skipped commit/ })).toBeNull();
    expect(document.querySelector("[data-finding-id]")).toBeNull();
  });

  test("a stale explain artifact shows the older-commit notice", async () => {
    getArtifact.mockImplementation(async ({ kind }) =>
      kind === "explain"
        ? { artifact: explainArtifact.artifact, stale: true }
        : {},
    );
    await renderDetail();

    expect(
      await screen.findByText(/This answer is from an older commit/),
    ).toBeDefined();
    expect(screen.getByText("This PR adds a checkout line.")).toBeDefined();
  });

  test("review and explain show via MCP provenance with the signature", async () => {
    getArtifact.mockImplementation(async ({ kind }) =>
      kind === "review" ? reviewArtifact : explainArtifact,
    );
    await renderDetail();

    expect(await screen.findAllByText(/via MCP/)).toBeDefined();
    expect(screen.getAllByText(/Banana/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("This PR adds a checkout line.")).toBeDefined();
  });

  test("empty review and explain sections name the harness", async () => {
    await renderDetail();

    expect(
      await screen.findByText(/Ask your harness to run a Triage review/),
    ).toBeDefined();
    expect(
      screen.getByText(/Ask your harness to publish one to Triage/),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: /Start review/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Explain this PR/ }),
    ).toBeNull();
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
      context: [],
      dependencies: [],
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
      context: [],
      dependencies: [],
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

    getPR.mockImplementation(async () => ({
      pr,
      context: [],
      dependencies: [],
    }));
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
      return {
        pr: detailCalls === 1 ? pr : movedPR,
        context: [],
        dependencies: [],
      };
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
    getPR.mockImplementation(async () => ({
      pr: merged ? mergedPR : myPR,
      context: [],
      dependencies: [],
    }));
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
    getPR.mockImplementation(async () => ({
      pr: merged ? mergedPR : myPR,
      context: [],
      dependencies: [],
    }));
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

describe("PRDetail dependencies", () => {
  const openDependency = {
    repo: "acme/api",
    number: 128,
    state: "open" as const,
    rationale: "API progress fields must land first",
  };

  test("shows direct dependencies in Context and adds and removes links", async () => {
    getConfig.mockImplementation(async () =>
      makeConfig({
        repos: [
          { owner: "acme", name: "web" },
          { owner: "acme", name: "api" },
        ],
      }),
    );
    getPR.mockImplementation(async () => ({
      pr,
      context: [],
      dependencies: [openDependency],
    }));
    addPRDependency.mockImplementation(async () => ({
      dependencies: [
        openDependency,
        {
          repo: "acme/api",
          number: 130,
          state: "open" as const,
          rationale: "Needs the endpoint",
        },
      ],
    }));
    removePRDependency.mockImplementation(async () => ({
      dependencies: [openDependency],
    }));
    await renderDetail();

    // Collapsed Context still surfaces the first unresolved dependency.
    expect(screen.getByText("Waiting on")).toBeDefined();
    expect(
      screen.getAllByText("API progress fields must land first").length,
    ).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /Context/ }));
    expect(screen.getByText("Dependencies")).toBeDefined();
    expect(screen.getByText("Open")).toBeDefined();

    fireEvent.click(screen.getByText("Add dependency"));
    fireEvent.change(screen.getByLabelText(/Tracked repo/), {
      target: { value: "acme/api" },
    });
    fireEvent.change(screen.getByLabelText(/PR number/), {
      target: { value: "130" },
    });
    fireEvent.change(screen.getByLabelText(/Rationale/), {
      target: { value: "Needs the endpoint" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(addPRDependency).toHaveBeenCalled());
    expect(addPRDependency).toHaveBeenCalledWith({
      repo: "acme/web",
      number: 42,
      targetRepo: "acme/api",
      targetNumber: 130,
      rationale: "Needs the endpoint",
    });
    expect(await screen.findByText("Needs the endpoint")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove acme/api #130" }),
    );
    await waitFor(() => expect(removePRDependency).toHaveBeenCalled());
    expect(removePRDependency).toHaveBeenCalledWith({
      repo: "acme/web",
      number: 42,
      targetRepo: "acme/api",
      targetNumber: 130,
    });
  });

  test("jumps to an open upstream PR and links a resolved one to GitHub", async () => {
    const upstream = makePR({
      repo: "acme/api",
      number: 128,
      title: "API upstream",
    });
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "mine"], {
      prs: [upstream],
      viewer: { login: "viewer", name: "Viewer" },
    } satisfies PRListResponse);
    useUIStore.setState({
      selectedRepo: null,
      activeTabID: "mine",
      selectedPR: "acme/web#42",
      detailOpen: true,
    });
    getPR.mockImplementation(async () => ({
      pr,
      context: [],
      dependencies: [
        openDependency,
        {
          repo: "acme/api",
          number: 121,
          state: "merged" as const,
        },
      ],
    }));
    renderWithQuery(<PRDetail repo="acme/web" number={42} tabID="mine" />, {
      client,
    });
    await screen.findByText("added line");

    fireEvent.click(screen.getByRole("button", { name: /Context/ }));
    fireEvent.click(screen.getByRole("button", { name: "acme/api #128" }));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#128");

    const external = screen.getByRole("link", { name: /acme\/api #121/ });
    expect(external.getAttribute("href")).toBe(
      "https://github.com/acme/api/pull/121",
    );
  });

  test("a successful merge clears dependent summaries in the cached list", async () => {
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
    const downstream = makePR({
      repo: "acme/web",
      number: 214,
      title: "Web consumer",
    });
    let merged = false;
    getPR.mockImplementation(async () => ({
      pr: merged ? mergedPR : myPR,
      context: [],
      dependencies: [],
    }));
    mergePR.mockImplementation(async () => {
      merged = true;
      return { ok: true };
    });
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "mine"], {
      prs: [myPR, downstream],
      viewer: { login: "viewer", name: "Viewer" },
      dependencies: {
        "acme/web#214": [
          { repo: "acme/web", number: 42, state: "open" as const },
        ],
      },
    } satisfies PRListResponse);
    renderWithQuery(<PRDetail repo="acme/web" number={42} tabID="mine" />, {
      client,
    });
    await screen.findByText("added line");

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
    fireEvent.click(
      within(screen.getByLabelText("Confirm squash merge")).getByRole(
        "button",
        { name: "Squash merge" },
      ),
    );
    await waitFor(() => expect(mergePR).toHaveBeenCalled());
    await screen.findByText(/Merged into/);
    const cached = client.getQueryData<PRListResponse>(["prs", null, "mine"]);
    expect(cached?.dependencies?.["acme/web#214"]?.[0]?.state).toBe("merged");
  });

  test("merge confirmation names unresolved dependencies", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    getPR.mockImplementation(async () => ({
      pr: myPR,
      context: [],
      dependencies: [
        openDependency,
        {
          repo: "acme/api",
          number: 129,
          state: "unknown" as const,
        },
        {
          repo: "acme/api",
          number: 121,
          state: "merged" as const,
        },
      ],
    }));
    await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
    const confirm = screen.getByLabelText("Confirm squash merge");
    expect(
      within(confirm).getByText(
        "Unresolved dependencies: acme/api #128 is open and acme/api #129 has unknown status.",
      ),
    ).toBeDefined();
    expect(within(confirm).queryByText(/acme\/api #121/)).toBeNull();
  });
});
