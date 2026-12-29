import { describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, within } from "@testing-library/react";
import type { ActionArtifact } from "../../../lib/types";
import { renderWithQuery } from "../../../test/render";
import { ExplainSection } from "./ExplainSection";

const artifact: ActionArtifact = {
  action: "explain",
  origin: "mcp",
  signature: "Banana",
  createdAt: "2026-06-15T12:00:00Z",
  markdown: "## Answer",
  model: "",
  promptVersion: "",
  sha: "abc1234def5678",
  usage: { inputTokens: 0, outputTokens: 0, totalCostUsd: 0 },
};

function renderSection({
  current = artifact,
  stale = false,
  loading = false,
  error = null,
  onRetry = () => {},
}: {
  current?: ActionArtifact | null;
  stale?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
} = {}) {
  return renderWithQuery(
    <ExplainSection
      artifact={current ?? undefined}
      stale={stale}
      loading={loading}
      error={error}
      onRetry={onRetry}
    />,
  );
}

describe("ExplainSection", () => {
  test("renders the explanation", () => {
    renderSection();
    expect(screen.getByText("Answer")).toBeDefined();
  });

  test("renders the brand mark once in the disclosure header", () => {
    renderSection();
    const toggle = screen.getByRole("button", { name: /Explain/ });
    const marks = within(toggle).getAllByTestId("brand-mark");
    expect(marks).toHaveLength(1);
  });

  test("loading shows a loading state instead of the harness hint", () => {
    renderSection({ current: null, loading: true });
    expect(screen.getByText("Loading explanation…")).toBeDefined();
    expect(screen.queryByText(/No explanation yet/)).toBeNull();
  });

  test("a failed load shows an error with retry", () => {
    const onRetry = mock(() => {});
    renderSection({ current: null, error: "boom", onRetry });
    expect(screen.getByRole("alert").textContent).toContain("boom");
    expect(screen.queryByText(/No explanation yet/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test("an empty response shows the harness hint without provenance", () => {
    renderSection({ current: null });
    expect(screen.getByText(/No explanation yet/)).toBeDefined();
    expect(screen.queryByText(/via MCP/)).toBeNull();
  });
});
