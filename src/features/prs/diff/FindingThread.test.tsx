import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { ReviewFinding } from "../../../lib/types";
import { ReviewFindingsContext } from "./ReviewFindingsContext";
import { FindingThread } from "./FindingThread";

function makeFinding(overrides: Partial<ReviewFinding>): ReviewFinding {
  return {
    id: "finding-1",
    anchored: true,
    category: "correctness",
    claim: "The early return skips commit.",
    file: "src/app.ts",
    line: 2,
    severity: "blocking",
    title: "Skipped commit",
    ...overrides,
  };
}

function renderThread(finding: ReviewFinding) {
  return render(
    <ReviewFindingsContext value={{ stale: false }}>
      <FindingThread finding={finding} />
    </ReviewFindingsContext>,
  );
}

describe("FindingThread", () => {
  test("shows severity and category tags with title, claim and suggestion", () => {
    renderThread(
      makeFinding({
        severity: "blocking",
        category: "correctness",
        suggestion: "Call commit before returning.",
      }),
    );

    expect(screen.getByText("blocking")).toBeDefined();
    const tag = screen.getByText("correctness");
    expect(tag.querySelector("svg")).toBeNull();
    expect(screen.getByText("Skipped commit")).toBeDefined();
    expect(screen.getByText("The early return skips commit.")).toBeDefined();
    expect(screen.getByText("Call commit before returning.")).toBeDefined();
  });

  test("marks a security finding with a shield icon", () => {
    renderThread(
      makeFinding({
        severity: "nitpick",
        category: "security",
        title: "Use constant-time compare",
      }),
    );

    expect(screen.getByText("nitpick")).toBeDefined();
    const tag = screen.getByText("security");
    expect(tag.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("Use constant-time compare")).toBeDefined();
  });
});
