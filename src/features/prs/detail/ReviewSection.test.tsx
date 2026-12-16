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
  onFocusFinding = () => {},
}: {
  artifact?: ActionArtifact;
  review?: ReviewDocument;
  stale?: boolean;
  onFocusFinding?: (finding: ReviewFinding) => void;
} = {}) {
  return renderWithQuery(
    <ReviewSection
      pr={makePR({ reviewState: "changes_requested" })}
      artifact={
        current === artifact ? { ...current, review: currentReview } : current
      }
      stale={stale}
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

  test("a fresh head with no artifact shows the harness hint", () => {
    renderWithQuery(
      <ReviewSection
        pr={makePR()}
        artifact={undefined}
        stale={false}
        comments={[]}
        onFocusFinding={() => {}}
      />,
    );
    expect(
      screen.getByText(/Ask your harness to run a Triage review/),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: /Start review/ })).toBeNull();
  });
});
