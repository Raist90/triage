import {
  afterAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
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
  ReviewDelta,
  PRCommentsResponse,
  PRDetailResponse,
  PRListResponse,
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
import {
  activateTestQuery,
  createTestQueryClient,
  renderWithQuery,
} from "../../test/render";
import { applyPRPatch, getPROverlays, settlePROverlay } from "./prOverlays";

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
    return { pr, context: [] };
  },
);
const getPRDiff = mock(async () => diff);
const getPRs = mock(async (): Promise<PRListResponse> => ({
  prs: [],
  viewer: { login: "viewer", name: "Viewer" },
}));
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
const setPRDraft = mock(async () => ({ ok: true }));
const closePR = mock(async () => ({ ok: true }));

mock.module("../../lib/api", () => ({
  ...actualApi,
  getConfig,
  getPR,
  getPRDiff,
  getPRs,
  getArtifact,
  getPRComments,
  mergePR,
  setPRDraft,
  closePR,
  getReviewDelta,
}));

// `mock.module` must run before the component module is evaluated, and static
// imports hoist above it; this test intentionally exercises that boundary.
const { SettingsDialog } = await import("../../components/SettingsDialog");
const { PRDetail } = await import("./PRDetail");
const { acceptPendingPRList } = await import("./prListState");

const initialUIState = useUIStore.getState();

beforeEach(() => {
  useUIStore.setState(
    {
      ...initialUIState,
      reviewBarOpen: true,
      selectedPR: "acme/web#42",
      detailOpen: true,
    },
    true,
  );
  getConfig.mockClear();
  getPR.mockClear();
  getPRDiff.mockClear();
  getPRs.mockClear();
  getArtifact.mockClear();
  getPRComments.mockClear();
  mergePR.mockClear();
  setPRDraft.mockClear();
  closePR.mockClear();
  getReviewDelta.mockClear();
  mergePR.mockImplementation(async () => ({ ok: true }));
  setPRDraft.mockImplementation(async () => ({ ok: true }));
  closePR.mockImplementation(async () => ({ ok: true }));
  getConfig.mockImplementation(async () => makeConfig());
  getPR.mockImplementation(async () => ({ pr, context: [] }));
  getPRDiff.mockImplementation(async () => diff);
  getPRs.mockImplementation(async () => ({
    prs: [],
    viewer: { login: "viewer", name: "Viewer" },
  }));
  getArtifact.mockImplementation(async () => ({}));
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

  test("keeps checkpoints read-only", async () => {
    getPR.mockImplementation(async () => ({
      pr: owned,
      context: [],
      ownerCheckpoint: { status: "current", checkpoint },
    }));
    getPRDiff.mockImplementation(async () => ({ ...diff, headSHA: ownerHead }));
    await renderDetail();
    expect(
      screen.queryByRole("button", { name: /reviewed|checkpoint/i }),
    ).toBeNull();
  });
  test("falls back to the full diff when the comparison is incomplete", async () => {
    getPR.mockImplementation(async () => ({
      pr: owned,
      context: [],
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
    fireEvent.click(await screen.findByRole("tab", { name: "Diff" }));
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
    fireEvent.click(await screen.findByRole("tab", { name: "Diff" }));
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
      fireEvent.click(await screen.findByRole("tab", { name: "Diff" }));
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
        await screen.findByRole("button", { name: /Skipped commit/ }),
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
    } finally {
      scroll.restore();
    }
  });
});

describe("PRDetail document", () => {
  test("shows only the selected queue heading while navigating between pending PRs", () => {
    const client = createTestQueryClient();
    useUIStore.setState({ activeTabID: "all" });
    client.setQueryData(["prs", null, "all"], {
      prs: [pr, { ...pr, number: 43, title: "Second change" }],
    });
    getPR.mockImplementation(() => new Promise<PRDetailResponse>(() => {}));
    const { rerender } = renderWithQuery(
      <PRDetail repo="acme/web" number={42} />,
      { client },
    );
    expect(
      screen.getByRole("heading", { name: "Add checkout flow" }),
    ).toBeDefined();
    expect(screen.queryByText("Checkout body copy.")).toBeNull();
    rerender(<PRDetail repo="acme/web" number={43} />);
    expect(screen.queryByText("Add checkout flow")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Second change" }),
    ).toBeDefined();
    rerender(<PRDetail repo="acme/api" number={43} />);
    expect(screen.queryByText("Second change")).toBeNull();
  });

  test("separates the prefix and prioritizes conflicts over passing checks", async () => {
    const title = "feat(mcp)!: expose review finding dismissal";
    getPR.mockImplementation(async () => ({
      pr: makePR({ title, mergeStateStatus: "dirty" }),
      context: [],
    }));
    await renderDetail();
    const heading = screen.getByRole("heading", {
      name: "Expose review finding dismissal",
    });
    expect(heading.title).toBe(title);
    expect(screen.getByText("feat(mcp)!")).toBeDefined();
    expect(screen.queryByText("Checks passing")).toBeNull();
    expect(screen.getByText("Merge conflicts")).toBeDefined();
    fireEvent.click(screen.getByRole("tab", { name: "Diff" }));
    expect(screen.getByText("Merge conflicts")).toBeDefined();
  });

  test("groups failures in one status on both tabs", async () => {
    getPR.mockImplementation(async () => ({
      pr: makePR({ checkStatus: "failure", mergeable: "conflicting" }),
      context: [],
    }));
    await renderDetail();
    const label = "Checks failing · Merge conflicts";
    expect(screen.getByText(label)).toBeDefined();
    fireEvent.click(screen.getByRole("tab", { name: "Diff" }));
    expect(screen.getByText(label)).toBeDefined();
  });

  test("opens Overview and supports roving tabs and same-PR intent", async () => {
    await renderDetail();
    const overview = screen.getByRole("tab", {
      name: "Overview",
      selected: true,
    });
    expect(screen.queryByText("Merge conflicts")).toBeNull();
    expect(screen.getByText("Checks passing")).toBeDefined();
    expect(screen.getByRole("heading", { name: pr.title })).toBeDefined();
    const diffTab = screen.getByRole("tab", { name: "Diff" });
    fireEvent.keyDown(overview, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(diffTab);
    expect(screen.getByRole("button", { name: /Files/ })).toBeDefined();
    fireEvent.keyDown(diffTab, { key: "Home" });
    expect(document.activeElement).toBe(overview);
    fireEvent.keyDown(overview, { key: "End" });
    expect(diffTab.getAttribute("aria-selected")).toBe("true");
    act(() =>
      useUIStore.getState().setDetailIntent({ prKey: "acme/web#42", token: 7 }),
    );
    await waitFor(() =>
      expect(overview.getAttribute("aria-selected")).toBe("true"),
    );
    expect(screen.queryByRole("button", { name: /Files/ })).toBeNull();
  });
  test("copies either branch independently and returns from a linked PR", async () => {
    const write = spyOn(navigator.clipboard, "writeText").mockResolvedValue(
      undefined,
    );
    try {
      getPR.mockImplementation(async () => ({
        pr: {
          ...pr,
          baseBranch: "feat/base",
          linkedPRs: [{ repo: pr.repo, number: 12, title: "Base" }],
        },
        context: [],
      }));
      await renderDetail();
      fireEvent.click(
        screen.getByLabelText("Copy source branch feat/checkout"),
      );
      await screen.findByLabelText("Copied");
      expect(write).toHaveBeenCalledWith("feat/checkout");
      fireEvent.click(screen.getByLabelText("Copy target branch feat/base"));
      expect(write).toHaveBeenCalledWith("feat/base");
      expect(useUIStore.getState().selectedPR).toBe("acme/web#42");
      fireEvent.click(screen.getByLabelText("Open acme/web#12 · feat/base"));
      expect(useUIStore.getState().selectedPR).toBe("acme/web#12");
      fireEvent.click(screen.getByLabelText("Back to acme/web#42"));
      expect(useUIStore.getState().selectedPR).toBe("acme/web#42");
      expect(useUIStore.getState().detailOpen).toBe(true);
    } finally {
      write.mockRestore();
    }
  });

  test("offers a choice when several PRs use the target branch", async () => {
    getPR.mockImplementation(async () => ({
      pr: {
        ...pr,
        baseBranch: "stack",
        linkedPRs: [
          { repo: pr.repo, number: 12, title: "Base" },
          { repo: "acme/api", number: 12, title: "Other" },
        ],
      },
      context: [],
    }));
    await renderDetail();
    const picker = screen.getByLabelText("Open linked PR for stack");
    fireEvent.change(picker, { target: { value: "acme/api#12" } });
    expect(useUIStore.getState().selectedPR).toBe("acme/api#12");
  });
  test("the detail bar has back, identity, branch pair, Review, fullscreen and overflow", async () => {
    useUIStore.setState({ reviewBarOpen: true });
    await renderDetail();

    expect(screen.getByRole("button", { name: "Back to list" })).toBeDefined();
    expect(
      screen.getByLabelText("Copy source branch feat/checkout"),
    ).toBeDefined();
    expect(screen.getByLabelText("Copy target branch main")).toBeDefined();
    expect(screen.getByText("main").closest("button")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Enter fullscreen, hide side panels",
      }),
    ).toBeDefined();
    const toggle = screen.getByRole("button", { name: "Review" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      screen.getByRole("menuitem", { name: "Open on GitHub" }),
    ).toBeDefined();
    expect(
      screen.getByRole("menuitem", { name: /Request changes/ }),
    ).toBeDefined();
  });

  test("the Review toggle closes and reopens the bar without losing the draft", async () => {
    useUIStore.setState({ reviewBarOpen: true });
    await renderDetail();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Request changes/ }));
    const textarea = screen.getByLabelText("Draft review");
    fireEvent.change(textarea, { target: { value: "Keep this draft" } });

    const toggle = screen.getByRole("button", { name: "Review" });
    const bar = screen.getByLabelText("Review bar");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(bar.className).not.toContain("hidden");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(bar.className).toContain("hidden");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(
      (screen.getByLabelText("Draft review") as HTMLTextAreaElement).value,
    ).toBe("Keep this draft");
  });

  test("Escape closes Settings and keeps the selected PR open", async () => {
    await renderDetail();
    const onClose = mock(() => {});
    const settings = renderWithQuery(
      <SettingsDialog
        open
        config={makeConfig()}
        connection="connected"
        configStatus="ready"
        onRetryConfig={() => {}}
        onClose={onClose}
      />,
    );

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useUIStore.getState().detailOpen).toBe(true);

    settings.unmount();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUIStore.getState().detailOpen).toBe(false);
  });

  test("Escape restores the dock before closing detail", async () => {
    useUIStore.setState({ reviewBarOpen: true });
    await renderDetail();
    fireEvent.click(screen.getByRole("button", { name: /Enter fullscreen/ }));
    expect(useUIStore.getState().reviewBarOpen).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUIStore.getState().reviewBarOpen).toBe(true);
    expect(useUIStore.getState().detailOpen).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUIStore.getState().detailOpen).toBe(false);
  });
  test("stored context entries render in Description even with an empty body", async () => {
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
        await screen.findByRole("button", { name: /Skipped commit/ }),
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
        await screen.findByRole("button", { name: /Skipped commit/ }),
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
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Request changes/ }));

    expect(screen.getByLabelText("Draft review")).toBeDefined();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByLabelText("Draft review")).toBeNull();
    expect(useUIStore.getState().detailOpen).toBe(true);
  });
});

describe("PRDetail read-only states and errors", () => {
  test("a merged PR keeps the document and loads its diff", async () => {
    getPR.mockImplementation(async () => ({
      pr: makePR({
        title: "fix: restore checkout",
        state: "merged",
        mergedAt: "2026-06-15T12:00:00Z",
        mergedBy: "octocat",
        mergeCommitSHA: "9f3c2abffee12",
      }),
      context: [],
    }));
    renderWithQuery(<PRDetail repo="acme/web" number={42} />);

    expect(await screen.findByText("Merged")).toBeDefined();
    expect(screen.getByText("Restore checkout")).toBeDefined();
    expect(screen.getByText("fix")).toBeDefined();
    expect(screen.getByRole("tab", { name: "Diff" })).toBeDefined();
    expect(screen.getByLabelText("Review bar")).toBeDefined();
    await waitFor(() => expect(getPRDiff).toHaveBeenCalled());
  });

  test("a closed PR keeps the document and review bar", async () => {
    getPR.mockImplementation(async () => ({
      pr: makePR({ state: "closed", isDraft: false }),
      context: [],
    }));
    renderWithQuery(<PRDetail repo="acme/web" number={42} />);

    expect(await screen.findByText("Closed")).toBeDefined();
    expect(screen.queryByText("Merge commit")).toBeNull();
    expect(screen.getByLabelText("Review bar")).toBeDefined();
  });

  test("external completion preserves the selected Diff and updates the deck", async () => {
    const pr = makePR();
    getPR.mockImplementation(async () => ({ pr, context: [] }));
    const { client } = await renderDetail();
    client.setQueryData(["prs", null, "all"], { prs: [pr] });
    const tab = screen.getByRole("tab", { name: "Diff" });
    fireEvent.click(tab);
    const panel = screen.getByRole("tabpanel", { name: "Diff" });
    const line = screen.getByText("added line");
    act(() =>
      client.setQueryData(["pr", "acme/web", 42], {
        pr: { ...pr, state: "merged", baseSHA: "after-merge" },
        context: [],
      }),
    );
    expect(await screen.findByText("Merged")).toBeDefined();
    expect(screen.getByRole("tabpanel", { name: "Diff" })).toBe(panel);
    expect(screen.getByText("added line")).toBe(line);
    expect(
      client.getQueryData<PRListResponse>(["prs", null, "all"])?.prs[0].state,
    ).toBe("merged");
    expect(useUIStore.getState().selectedPR).toBe("acme/web#42");
  });

  test("a remote head move flags Updated, keeps the open diff and refreshes on demand", async () => {
    const newHead = "fedcba9876543";
    const newPR = { ...pr, headSHA: newHead, title: "Moved head" };
    const newDiff = makeDiffResponse([makeFile({ path: "src/moved.ts" })], {
      headSHA: newHead,
    });
    const { client } = await renderDetail();
    fireEvent.click(screen.getByRole("tab", { name: "Diff" }));
    expect(screen.getByText("added line")).toBeDefined();

    act(() =>
      client.setQueryData(["pr", "acme/web", 42], {
        pr: newPR,
        context: [],
      }),
    );
    expect(await screen.findByText("Updated")).toBeDefined();
    expect(screen.getByText("added line")).toBeDefined();
    expect(screen.queryByText(/moved\.ts/)).toBeNull();

    getPR.mockImplementation(async () => ({ pr: newPR, context: [] }));
    getPRDiff.mockImplementation(async () => newDiff);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText(/moved\.ts/)).toBeDefined();
    expect(screen.queryByText("Updated")).toBeNull();
  });

  test("adopts a remote merge read-only without an Updated flag", async () => {
    const mergedPR = {
      ...pr,
      state: "merged",
      mergedAt: "2026-06-15T12:00:00Z",
      mergedBy: "viewer",
      mergeCommitSHA: "9f3c2abffee12",
    };
    const { client } = await renderDetail();
    act(() =>
      client.setQueryData(["pr", "acme/web", 42], {
        pr: mergedPR,
        context: [],
      }),
    );
    expect(await screen.findByText("Merged")).toBeDefined();
    expect(screen.queryByText("Updated")).toBeNull();
  });

  test("blocks a stacked merge until its child merges and the parent refreshes", async () => {
    const parent = makePR({
      number: 42,
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/base",
      baseBranch: "main",
      defaultBranch: "main",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    const child = makePR({
      number: 43,
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/child",
      baseBranch: "feat/base",
      defaultBranch: "main",
    });
    getPR.mockImplementation(async () => ({ pr: parent, context: [] }));
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "all"], {
      prs: [parent, child],
      viewer: { login: "viewer", name: "Viewer" },
    });
    renderWithQuery(<PRDetail repo="acme/web" number={42} />, { client });
    await screen.findByText("added line");

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      (
        screen.getByRole("menuitem", {
          name: "Squash merge",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.getByText("Merge blocked until #43 merges into this branch."),
    ).toBeDefined();

    const childKey = "acme/web#43";
    act(() => {
      const token = applyPRPatch(client, childKey, { state: "merging" });
      settlePROverlay(client, childKey, token);
    });
    await waitFor(() =>
      expect(
        screen.getByText("Merge blocked until this pull request is refreshed."),
      ).toBeDefined(),
    );
    expect(await screen.findByText("Updated")).toBeDefined();

    const updatedParent = { ...parent, headSHA: "newparenthead" };
    getPR.mockImplementation(async () => ({
      pr: updatedParent,
      context: [],
    }));
    getPRDiff.mockImplementation(async () => ({
      ...diff,
      headSHA: updatedParent.headSHA,
    }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText("Updated")).toBeNull();
    expect(
      (
        screen.getByRole("menuitem", {
          name: "Squash merge",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  test("leaving a flagged PR drops its cached detail and reconciles its list row", async () => {
    const { client, unmount } = await renderDetail();
    client.setQueryData(["prs", null, "all"], {
      prs: [pr],
      viewer: { login: "viewer", name: "Viewer" },
    });
    const moved = { ...pr, headSHA: "fedcba9876543" };
    act(() =>
      client.setQueryData(["pr", "acme/web", 42], {
        pr: moved,
        context: [],
      }),
    );
    expect(await screen.findByText("Updated")).toBeDefined();
    unmount();
    expect(client.getQueryData(["pr", "acme/web", 42])).toBeUndefined();
    expect(
      client.getQueryData(["pr-diff", "acme/web", 42, pr.headSHA]),
    ).toBeUndefined();
    expect(
      client.getQueryData<PRListResponse>(["prs", null, "all"])?.prs[0].headSHA,
    ).toBe(moved.headSHA);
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

    getPR.mockImplementation(async () => ({ pr, context: [] }));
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
      return { pr: detailCalls === 1 ? pr : movedPR, context: [] };
    });
    getPRDiff.mockImplementation(async () => movedDiff);

    const { client } = renderWithQuery(
      <PRDetail repo="acme/web" number={42} />,
    );
    expect(await screen.findByText("Updated")).toBeDefined();
    expect(screen.queryByText(/moved\.ts/)).toBeNull();

    await waitFor(() =>
      expect(
        client.getQueryData(["pr-diff", "acme/web", 42, movedSHA]),
      ).toBeDefined(),
    );
    expect(
      client.getQueryData(["pr-diff", "acme/web", 42, pr.headSHA]),
    ).toBeUndefined();
    expect(detailCalls).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText(/moved\.ts/)).toBeDefined();
    expect(screen.queryByText("Updated")).toBeNull();
  });
});

describe("PRDetail Manage", () => {
  test("squash merge runs from Manage and shows the merged state", async () => {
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
    }));
    useUIStore.setState({ detailFullscreen: true });
    await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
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
    expect(await screen.findByText("Merged")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();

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
    }));
    const { client } = await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Request changes/ }));
    expect(screen.getByLabelText("Draft review")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Close pull request" }),
    );
    expect(screen.getByLabelText("Confirm close pull request")).toBeDefined();

    merged = true;
    await act(() =>
      client.invalidateQueries({ queryKey: ["pr", "acme/web", 42] }),
    );

    expect(await screen.findByText("Merged")).toBeDefined();
    expect(screen.queryByLabelText("Draft review")).toBeNull();
    expect(screen.queryByLabelText("Confirm close pull request")).toBeNull();

    // Nothing hidden is left consuming Escape; it closes the detail.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUIStore.getState().detailOpen).toBe(false);
  });

  test("draft toggle applies immediately and rolls back with an error", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      isDraft: false,
    });
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    let reject!: (error: Error) => void;
    setPRDraft.mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    );
    useUIStore.setState({ detailFullscreen: true });
    const { client } = await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Convert to draft" }));
    await waitFor(() =>
      expect(setPRDraft).toHaveBeenCalledWith({
        repo: "acme/web",
        number: 42,
        draft: true,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      screen.getByRole("menuitem", { name: "Ready for review" }),
    ).toBeDefined();

    act(() => reject(new Error("draft rejected")));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("draft rejected"),
    );
    expect(getPROverlays(client)["acme/web#42"]).toBeUndefined();
    expect(
      screen.getByRole("menuitem", { name: "Convert to draft" }),
    ).toBeDefined();
  });

  test("a successful draft toggle adopts the refreshed detail without Updated", async () => {
    const draftPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      isDraft: true,
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    const readyPR = {
      ...draftPR,
      isDraft: false,
      updatedAt: "2026-06-15T12:30:00Z",
    };
    let current = draftPR;
    getPR.mockImplementation(async () => ({ pr: current, context: [] }));
    setPRDraft.mockImplementation(async () => {
      current = readyPR;
      return { ok: true };
    });
    useUIStore.setState({ detailFullscreen: true });
    await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Ready for review" }));
    await waitFor(() =>
      expect(setPRDraft).toHaveBeenCalledWith({
        repo: "acme/web",
        number: 42,
        draft: false,
      }),
    );
    await waitFor(() =>
      expect(getPR.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText("Updated")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    await waitFor(() =>
      expect(
        (
          screen.getByRole("menuitem", {
            name: "Squash merge",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
  });

  test("a draft toggle keeps Updated when the confirming refetch also moves the head", async () => {
    const draftPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      isDraft: true,
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    const racedPR = {
      ...draftPR,
      isDraft: false,
      headSHA: "fedcba9876543",
      title: "Moved under draft toggle",
      updatedAt: "2026-06-15T12:30:00Z",
    };
    const movedDiff = makeDiffResponse([makeFile({ path: "src/moved.ts" })], {
      headSHA: racedPR.headSHA,
    });
    let current = draftPR;
    getPR.mockImplementation(async () => ({ pr: current, context: [] }));
    getPRDiff.mockImplementation(async () =>
      current === draftPR ? diff : movedDiff,
    );
    setPRDraft.mockImplementation(async () => {
      current = racedPR;
      return { ok: true };
    });
    useUIStore.setState({ detailFullscreen: true });
    await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Ready for review" }));
    await waitFor(() =>
      expect(setPRDraft).toHaveBeenCalledWith({
        repo: "acme/web",
        number: 42,
        draft: false,
      }),
    );
    await waitFor(() =>
      expect(getPR.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    expect(await screen.findByText("Updated")).toBeDefined();
    expect(screen.getByText("added line")).toBeDefined();
    expect(screen.queryByText(/moved\.ts/)).toBeNull();
  });

  test("an open merge confirmation is disabled when a remote update blocks merge", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    useUIStore.setState({ detailFullscreen: true });
    const { client } = await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
    const confirm = screen.getByLabelText("Confirm squash merge");
    expect(
      within(confirm)
        .getByRole("button", { name: "Squash merge" })
        .hasAttribute("disabled"),
    ).toBe(false);

    await act(async () => {
      client.setQueryData(["pr", "acme/web", 42], {
        pr: { ...myPR, title: "Renamed remotely" },
        context: [],
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(await screen.findByText("Updated")).toBeDefined();
    const blocked = screen.getByLabelText("Confirm squash merge");
    expect(
      within(blocked)
        .getByRole("button", { name: "Squash merge" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      within(blocked).getByText(
        "Merge blocked until this pull request is refreshed.",
      ),
    ).toBeDefined();
    expect(mergePR).not.toHaveBeenCalled();
  });

  test.each(["merging", "closing"] as const)(
    "blocks a child merge while its parent is %s",
    async (state) => {
      const parent = makePR({
        number: 42,
        branch: "feat/base",
        baseBranch: "main",
        defaultBranch: "main",
        author: "viewer",
        viewerLogin: "viewer",
        mergeable: "mergeable",
        mergeStateStatus: "clean",
      });
      const child = makePR({
        number: 43,
        title: "Child change",
        branch: "feat/child",
        baseBranch: "feat/base",
        defaultBranch: "main",
        author: "viewer",
        viewerLogin: "viewer",
        mergeable: "mergeable",
        mergeStateStatus: "clean",
      });
      getPR.mockImplementation(async () => ({ pr: child, context: [] }));
      const client = createTestQueryClient();
      useUIStore.setState({ activeTabID: "all" });
      client.setQueryData(["prs", null, "all"], {
        prs: [parent, child],
        viewer: { login: "viewer", name: "Viewer" },
      });
      renderWithQuery(<PRDetail repo="acme/web" number={43} />, { client });
      await screen.findByText("added line");
      act(() => {
        applyPRPatch(client, "acme/web#42", { state });
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      expect(
        (
          screen.getByRole("menuitem", {
            name: "Squash merge",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
      expect(
        screen.getByText("Merge blocked while #42 is merging."),
      ).toBeDefined();
    },
  );

  test("blocks a parent merge from a child listed in another tab", async () => {
    const parent = makePR({
      number: 42,
      branch: "feat/base",
      baseBranch: "main",
      defaultBranch: "main",
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    const child = makePR({
      number: 43,
      title: "Child change",
      branch: "feat/child",
      baseBranch: "feat/base",
      defaultBranch: "main",
    });
    getPR.mockImplementation(async () => ({ pr: parent, context: [] }));
    const client = createTestQueryClient();
    useUIStore.setState({ activeTabID: "all" });
    client.setQueryData(["prs", null, "all"], {
      prs: [],
      viewer: { login: "viewer", name: "Viewer" },
    });
    client.setQueryData(["prs", null, "mine"], {
      prs: [parent, child],
      viewer: { login: "viewer", name: "Viewer" },
    });
    renderWithQuery(<PRDetail repo="acme/web" number={42} />, { client });
    await screen.findByText("added line");

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      (
        screen.getByRole("menuitem", {
          name: "Squash merge",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.getByText("Merge blocked until #43 merges into this branch."),
    ).toBeDefined();
  });

  test("blocks a child merge when the parent link comes from the detail", async () => {
    const child = makePR({
      number: 43,
      title: "Child change",
      branch: "feat/child",
      baseBranch: "feat/base",
      defaultBranch: "main",
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
      linkedPRs: [{ repo: "acme/web", number: 42, title: "Parent" }],
    });
    getPR.mockImplementation(async () => ({ pr: child, context: [] }));
    const client = createTestQueryClient();
    useUIStore.setState({ activeTabID: "all" });
    applyPRPatch(client, "acme/web#42", { state: "merging" });
    renderWithQuery(<PRDetail repo="acme/web" number={43} />, { client });
    await screen.findByText("added line");

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      (
        screen.getByRole("menuitem", {
          name: "Squash merge",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.getByText("Merge blocked while #42 is merging."),
    ).toBeDefined();
  });

  test("merge shows progress before confirmation and retains the completed row", async () => {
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
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    let resolve!: (result: { ok: boolean }) => void;
    mergePR.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    useUIStore.setState({ detailFullscreen: true });
    const { client } = await renderDetail();
    const key = "acme/web#42";
    client.setQueryData<PRListResponse>(["prs", null, "all"], {
      prs: [myPR],
      viewer: { login: "viewer", name: "Viewer" },
    });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Request changes/ }));
    expect(screen.getByLabelText("Draft review")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
    fireEvent.click(
      within(screen.getByLabelText("Confirm squash merge")).getByRole(
        "button",
        {
          name: "Squash merge",
        },
      ),
    );

    await waitFor(() => expect(mergePR).toHaveBeenCalled());
    expect(screen.getByText("Merging…")).toBeDefined();
    expect(screen.queryByLabelText("Draft review")).toBeNull();
    expect(getPROverlays(client)[key]?.patch.state).toBe("merging");
    expect(
      client.getQueryData<PRListResponse>(["prs", null, "all"])?.prs,
    ).toHaveLength(1);

    getPR.mockImplementation(async () => ({ pr: mergedPR, context: [] }));
    act(() => resolve({ ok: true }));
    await waitFor(() => expect(getPROverlays(client)[key]).toBeUndefined());
    expect(
      client.getQueryData<PRListResponse>(["prs", null, "all"])?.prs[0].state,
    ).toBe("merged");
    expect(await screen.findByText("Merged")).toBeDefined();
  });

  test("a successful merge refreshes active lists and keeps the completed PR open", async () => {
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
    const other = makePR({
      number: 7,
      title: "Other change",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const viewer = { login: "viewer", name: "Viewer" };
    let merged = false;
    getPR.mockImplementation(async () => ({
      pr: merged ? mergedPR : myPR,
      context: [],
    }));
    const client = createTestQueryClient();
    const stop = activateTestQuery(client, ["prs", null, "all"], {
      prs: [myPR, other],
      viewer,
    });
    try {
      renderWithQuery(<PRDetail repo="acme/web" number={42} />, { client });
      await screen.findByText("added line");
      getPRs.mockImplementation(async () => ({ prs: [other], viewer }));

      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
      mergePR.mockImplementation(async () => {
        merged = true;
        return { ok: true };
      });
      fireEvent.click(
        within(screen.getByLabelText("Confirm squash merge")).getByRole(
          "button",
          { name: "Squash merge" },
        ),
      );

      await waitFor(() =>
        expect(getPRs).toHaveBeenCalledWith({
          tab: "all",
          repo: null,
          refresh: true,
        }),
      );
      expect(await screen.findByText("Merged")).toBeDefined();
      expect(
        screen.getByRole("heading", { name: "Add checkout flow" }),
      ).toBeDefined();
      expect(useUIStore.getState().selectedPR).toBe("acme/web#42");
      expect(useUIStore.getState().detailOpen).toBe(true);
      const staged: PRListResponse = { prs: [other], viewer };
      await waitFor(() =>
        expect(client.getQueryData(["prs-pending", null, "all"])).toEqual(
          staged,
        ),
      );
      // The completed row stays in the accepted deck until Update list.
      expect(
        client
          .getQueryData<PRListResponse>(["prs", null, "all"])
          ?.prs.map((pr) => pr.number),
      ).toEqual([42, 7]);
      expect(acceptPendingPRList(client, "all")).toBe(true);
      expect(
        client.getQueryData<PRListResponse>(["prs", null, "all"])?.prs,
      ).toEqual([other]);
    } finally {
      stop();
    }
  });

  test("a successful close stages a reordered list while the completed PR stays open", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    const closedPR = { ...myPR, state: "closed" as const };
    const other = makePR({
      number: 8,
      title: "Older other",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    const extra = makePR({
      number: 9,
      title: "Extra row",
      updatedAt: "2026-06-15T12:00:00Z",
    });
    const viewer = { login: "viewer", name: "Viewer" };
    let closed = false;
    getPR.mockImplementation(async () => ({
      pr: closed ? closedPR : myPR,
      context: [],
    }));
    const client = createTestQueryClient();
    const stop = activateTestQuery(client, ["prs", null, "all"], {
      prs: [myPR, other],
      viewer,
    });
    try {
      renderWithQuery(<PRDetail repo="acme/web" number={42} />, { client });
      await screen.findByText("added line");
      const background: PRListResponse = { prs: [other, extra], viewer };
      getPRs.mockImplementation(async () => background);

      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Close pull request" }),
      );
      closePR.mockImplementation(async () => {
        closed = true;
        return { ok: true };
      });
      fireEvent.click(
        within(screen.getByLabelText("Confirm close pull request")).getByRole(
          "button",
          { name: "Close pull request" },
        ),
      );

      await waitFor(() =>
        expect(getPRs).toHaveBeenCalledWith({
          tab: "all",
          repo: null,
          refresh: true,
        }),
      );
      expect(await screen.findByText("Closed")).toBeDefined();
      expect(useUIStore.getState().selectedPR).toBe("acme/web#42");
      expect(useUIStore.getState().detailOpen).toBe(true);
      await waitFor(() =>
        expect(client.getQueryData(["prs-pending", null, "all"])).toEqual(
          background,
        ),
      );
      const accepted = client.getQueryData<PRListResponse>([
        "prs",
        null,
        "all",
      ]);
      expect(accepted?.prs.map((pr) => pr.number)).toContain(42);
    } finally {
      stop();
    }
  });

  test("does not advance after selection changes before a merge resolves", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    let resolve!: (result: { ok: boolean }) => void;
    mergePR.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { client } = await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
    fireEvent.click(
      within(screen.getByLabelText("Confirm squash merge")).getByRole(
        "button",
        {
          name: "Squash merge",
        },
      ),
    );
    await waitFor(() => expect(mergePR).toHaveBeenCalled());

    act(() => useUIStore.setState({ selectedPR: "acme/web#99" }));
    act(() => resolve({ ok: true }));
    await waitFor(() =>
      expect(getPROverlays(client)["acme/web#42"]).toBeUndefined(),
    );
    expect(useUIStore.getState().selectedPR).toBe("acme/web#99");
  });

  test("does not advance after the detail closes before a close resolves", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    let resolve!: (result: { ok: boolean }) => void;
    closePR.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { client } = await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Close pull request" }),
    );
    fireEvent.click(
      within(screen.getByLabelText("Confirm close pull request")).getByRole(
        "button",
        { name: "Close pull request" },
      ),
    );
    await waitFor(() => expect(closePR).toHaveBeenCalled());

    act(() => useUIStore.getState().closeDetail());
    act(() => resolve({ ok: true }));
    await waitFor(() =>
      expect(getPROverlays(client)["acme/web#42"]).toBeUndefined(),
    );
    expect(useUIStore.getState().detailOpen).toBe(false);
  });

  test("close retains the list row and shows progress before GitHub answers", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    let resolve!: (result: { ok: boolean }) => void;
    closePR.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    useUIStore.setState({ detailFullscreen: true });
    const { client } = await renderDetail();
    const key = "acme/web#42";
    client.setQueryData<PRListResponse>(["prs", null, "all"], {
      prs: [myPR],
      viewer: { login: "viewer", name: "Viewer" },
    });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Close pull request" }),
    );
    fireEvent.click(
      within(screen.getByLabelText("Confirm close pull request")).getByRole(
        "button",
        { name: "Close pull request" },
      ),
    );

    await waitFor(() => expect(closePR).toHaveBeenCalled());
    expect(screen.getByText("Closing…")).toBeDefined();
    expect(getPROverlays(client)[key]?.patch.state).toBe("closing");

    getPR.mockImplementation(async () => ({
      pr: { ...myPR, state: "closed" },
      context: [],
    }));
    act(() => resolve({ ok: true }));
    await waitFor(() => expect(getPROverlays(client)[key]).toBeUndefined());
    expect(
      client.getQueryData<PRListResponse>(["prs", null, "all"])?.prs[0].state,
    ).toBe("closed");
    expect(await screen.findByText("Closed")).toBeDefined();
  });

  test("a failed merge restores the open detail and the list row", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    let reject!: (error: Error) => void;
    mergePR.mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    );
    useUIStore.setState({ detailFullscreen: true });
    const { client } = await renderDetail();
    client.setQueryData<PRListResponse>(["prs", null, "all"], {
      prs: [myPR],
      viewer: { login: "viewer", name: "Viewer" },
    });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
    fireEvent.click(
      within(screen.getByLabelText("Confirm squash merge")).getByRole(
        "button",
        {
          name: "Squash merge",
        },
      ),
    );
    await waitFor(() => expect(mergePR).toHaveBeenCalled());
    expect(screen.getByText("Merging…")).toBeDefined();

    act(() => reject(new Error("branch is protected")));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "branch is protected",
      ),
    );
    expect(screen.queryByText("Merging…")).toBeNull();
    expect(getPROverlays(client)["acme/web#42"]).toBeUndefined();
    expect(
      client.getQueryData<PRListResponse>(["prs", null, "all"])?.prs,
    ).toHaveLength(1);
    expect(
      within(screen.getByLabelText("Confirm squash merge")).getByRole(
        "button",
        { name: "Squash merge" },
      ),
    ).toBeDefined();
  });

  test("a failed close restores the open detail, the list row and the confirmation", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    let reject!: (error: Error) => void;
    closePR.mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    );
    useUIStore.setState({ detailFullscreen: true });
    const { client } = await renderDetail();
    const key = "acme/web#42";
    client.setQueryData<PRListResponse>(["prs", null, "all"], {
      prs: [myPR],
      viewer: { login: "viewer", name: "Viewer" },
    });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Close pull request" }),
    );
    fireEvent.click(
      within(screen.getByLabelText("Confirm close pull request")).getByRole(
        "button",
        { name: "Close pull request" },
      ),
    );
    await waitFor(() => expect(closePR).toHaveBeenCalled());
    expect(screen.getByText("Closing…")).toBeDefined();

    act(() => reject(new Error("close rejected")));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("close rejected"),
    );
    expect(screen.queryByText("Closing…")).toBeNull();
    expect(getPROverlays(client)[key]).toBeUndefined();
    expect(
      client.getQueryData<PRListResponse>(["prs", null, "all"])?.prs,
    ).toHaveLength(1);
    const confirm = screen.getByLabelText("Confirm close pull request");
    expect(
      within(confirm)
        .getByRole("button", { name: "Close pull request" })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(screen.getByRole("button", { name: "More actions" })).toBeDefined();
  });

  test("a head change under an open merge confirmation closes it with a notice", async () => {
    const myPR = makePR({
      author: "viewer",
      viewerLogin: "viewer",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
      headSHA: "abc1234def5678",
    });
    getPR.mockImplementation(async () => ({ pr: myPR, context: [] }));
    useUIStore.setState({ detailFullscreen: true });
    const { client } = await renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Squash merge" }));
    expect(screen.getByLabelText("Confirm squash merge")).toBeDefined();

    await act(async () => {
      client.setQueryData(["pr", "acme/web", 42], {
        pr: { ...myPR, headSHA: "def9999abc123" },
        context: [],
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() =>
      expect(screen.queryByLabelText("Confirm squash merge")).toBeNull(),
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "changed before the merge",
    );
    expect(mergePR).not.toHaveBeenCalled();
  });
});

test("conversation opens the inline thread from Overview and closes a narrow overlay", async () => {
  getPRComments.mockImplementation(async () => ({
    comments: [makeInlineComment({ id: 91, body: "Check the line" })],
  }));
  const scroll = spyScrollIntoView();
  try {
    await renderDetail();
    fireEvent.click(
      await screen.findByRole("button", { name: /Check the line/ }),
    );
    expect(
      screen.getByRole("tab", { name: "Diff", selected: true }),
    ).toBeDefined();
    expect(useUIStore.getState().reviewBarOpen).toBe(
      window.matchMedia("(min-width: 1100px)").matches,
    );
    await waitFor(() =>
      expect(
        scroll.calls.some(
          ({ target }) => target.getAttribute("data-comment-id") === "91",
        ),
      ).toBe(true),
    );
  } finally {
    scroll.restore();
  }
});
