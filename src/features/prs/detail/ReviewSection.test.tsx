import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import * as actualApi from "../../../lib/api";
import type {
  ActionArtifact,
  ReviewDocument,
  ReviewFinding,
} from "../../../lib/types";
import { makePR } from "../../../test/fixtures";
import { renderWithQuery } from "../../../test/render";

const dismissFinding = mock(async () => emptyReview());
const restoreFinding = mock(async () => emptyReview());

mock.module("../../../lib/api", () => ({
  ...actualApi,
  dismissFinding,
  restoreFinding,
}));

const { ReviewSection } = await import("./ReviewSection");

function emptyReview(): ReviewDocument {
  return {
    findings: [],
    verdict: { safeToMerge: false, summary: "Needs work." },
  };
}

beforeEach(() => {
  dismissFinding.mockClear();
  restoreFinding.mockClear();
  dismissFinding.mockImplementation(async () => emptyReview());
  restoreFinding.mockImplementation(async () => emptyReview());
});

afterAll(() => {
  mock.module("../../../lib/api", () => actualApi);
});

const artifact: ActionArtifact = {
  action: "review",
  origin: "mcp",
  signature: "Banana",
  createdAt: "2026-06-15T12:00:00Z",
  markdown: "",
  model: "",
  promptVersion: "",
  sha: "abc1234def5678",
  usage: { inputTokens: 0, outputTokens: 0, totalCostUsd: 0 },
};

const legacyArtifact: ActionArtifact = {
  ...artifact,
  origin: undefined,
  signature: undefined,
  model: "haiku",
  promptVersion: "1",
};

const finding: ReviewFinding = {
  id: "finding-1",
  anchored: true,
  category: "risk",
  claim: "The early return skips commit.",
  file: "src/app.ts",
  line: 2,
  severity: "blocking",
  title: "Skipped commit",
};

const review: ReviewDocument = {
  findings: [finding],
  verdict: { safeToMerge: false, summary: "One blocking finding." },
};

function renderSection({
  artifact: current = artifact,
  review: currentReview = review,
  stale = false,
  loading = false,
  error = null,
  onRetry = () => {},
  onFocusFinding = () => {},
}: {
  artifact?: ActionArtifact | null;
  review?: ReviewDocument;
  stale?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onFocusFinding?: (finding: ReviewFinding) => void;
} = {}) {
  return renderWithQuery(
    <ReviewSection
      pr={makePR({ reviewState: "changes_requested" })}
      artifact={
        current === artifact
          ? { ...current, review: currentReview }
          : (current ?? undefined)
      }
      stale={stale}
      loading={loading}
      error={error}
      onRetry={onRetry}
      comments={[]}
      onFocusFinding={onFocusFinding}
    />,
  );
}

describe("ReviewSection", () => {
  test("shows GitHub review state and via MCP provenance with signature", () => {
    renderSection();
    expect(screen.getByText("Changes requested")).toBeDefined();
    expect(screen.getByText(/via MCP · Banana/)).toBeDefined();
  });

  test("shows via MCP without a signature", () => {
    renderSection({
      artifact: { ...artifact, signature: undefined },
    });
    expect(screen.getByText(/via MCP · /)).toBeDefined();
    expect(screen.queryByText(/Banana/)).toBeNull();
  });

  test("older artifacts keep the model label", () => {
    renderSection({
      artifact: { ...legacyArtifact, review },
    });
    expect(screen.getByText(/haiku/)).toBeDefined();
  });

  test("renders the verdict, counts and one index row per finding", () => {
    renderSection();
    expect(screen.getByText("Needs work")).toBeDefined();
    expect(screen.getByText(/1 blocking/)).toBeDefined();
    expect(screen.getByText("src/app.ts:2")).toBeDefined();
    expect(screen.getByText("Skipped commit")).toBeDefined();
  });

  test("clicking an index row asks the diff to focus that finding", () => {
    const onFocusFinding = mock(() => {});
    renderSection({ onFocusFinding });

    fireEvent.click(screen.getByText("src/app.ts:2"));

    expect(onFocusFinding).toHaveBeenCalledWith(finding);
  });

  test("a stale artifact says so and hides the index without a rerun button", () => {
    renderSection({ stale: true });
    expect(screen.getByText(/older commit/)).toBeDefined();
    expect(screen.queryByText("Skipped commit")).toBeNull();
    expect(screen.queryByRole("button", { name: /Re-run/ })).toBeNull();
  });

  test("loading shows a loading state instead of the harness hint", () => {
    renderSection({ artifact: null, loading: true });
    expect(screen.getByText("Loading review…")).toBeDefined();
    expect(
      screen.queryByText(/Ask your harness to run a Triage review/),
    ).toBeNull();
  });

  test("a failed load shows an error with retry instead of the harness hint", () => {
    const onRetry = mock(() => {});
    renderSection({
      artifact: null,
      error: "GitHub request failed",
      onRetry,
    });
    expect(screen.getByRole("alert").textContent).toContain(
      "GitHub request failed",
    );
    expect(
      screen.queryByText(/Ask your harness to run a Triage review/),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test("dismissing a finding calls the wrapper and invalidates the review query", async () => {
    const { client } = renderSection();
    const invalidate = mock(client.invalidateQueries.bind(client));
    client.invalidateQueries = invalidate;

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss Skipped commit" }),
    );

    await waitFor(() => {
      expect(dismissFinding).toHaveBeenCalledWith({
        repo: "acme/web",
        number: 42,
        findingID: "finding-1",
      });
    });
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ["pr-artifact", "acme/web", 42, "review"],
      });
    });
  });

  test("a dismissed group shows snapshots, expired note and restore", async () => {
    const dismissed: ReviewDocument = {
      ...review,
      dismissed: [
        {
          key: "K1",
          finding,
          headSHA: "abc1234def5678",
          checkedHead: "abc1234def5678",
          dismissedAt: "2026-06-15T12:00:00Z",
        },
        {
          key: "K2",
          finding: {
            ...finding,
            id: "finding-2",
            title: "Changed finding",
            line: 5,
          },
          headSHA: "abc1234def5678",
          checkedHead: "abc1234def5678",
          invalidatedHead: "def5678",
          dismissedAt: "2026-06-15T12:00:00Z",
        },
      ],
    };
    renderSection({ review: dismissed });

    expect(screen.getByText("Dismissed (2)")).toBeDefined();
    expect(screen.getByText("Changed finding")).toBeDefined();
    expect(screen.getByText("Code changed since dismissal.")).toBeDefined();

    const restoreButtons = screen.getAllByRole("button", { name: "Restore" });
    fireEvent.click(restoreButtons[0]);

    await waitFor(() => {
      expect(restoreFinding).toHaveBeenCalledWith({
        repo: "acme/web",
        number: 42,
        key: "K1",
      });
    });
  });

  test("an empty dismissed list renders no dismissed group", () => {
    renderSection({ review: { ...review, dismissed: [] } });
    expect(screen.queryByText(/Dismissed \(/)).toBeNull();
  });

  test("the dismiss control is busy while in flight and shows one alert on failure", async () => {
    let resolve: (value: ReviewDocument) => void = () => {};
    dismissFinding.mockImplementation(
      () =>
        new Promise<ReviewDocument>((done) => {
          resolve = done;
        }),
    );
    const first = renderSection();
    const button = screen.getByRole("button", {
      name: "Dismiss Skipped commit",
    });
    fireEvent.click(button);
    await waitFor(() => {
      expect(
        (
          screen.getByRole("button", {
            name: "Dismiss Skipped commit",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    });
    resolve(emptyReview());
    await waitFor(() => expect(dismissFinding).toHaveBeenCalledTimes(1));
    first.unmount();

    dismissFinding.mockImplementation(async () => {
      throw new Error("dismiss failed");
    });
    renderSection();
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss Skipped commit" }),
    );
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain("dismiss failed");
  });

  test("a fresh head with no artifact shows the harness hint", () => {
    renderWithQuery(
      <ReviewSection
        pr={makePR()}
        artifact={undefined}
        stale={false}
        loading={false}
        error={null}
        onRetry={() => {}}
        comments={[]}
        onFocusFinding={() => {}}
      />,
    );
    expect(
      screen.getByText(/Ask your harness to run a Triage review/),
    ).toBeDefined();
    expect(screen.queryByText(/via MCP/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Start review/ })).toBeNull();
  });
});
