import { describe, expect, mock, test } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import type {
  ActionArtifact,
  ReviewDocument,
  ReviewFinding,
} from "../../../lib/types";
import { makePR } from "../../../test/fixtures";
import { renderWithQuery } from "../../../test/render";
import { ReviewSection } from "./ReviewSection";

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
