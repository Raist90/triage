import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { ReviewDocument, ReviewFinding } from "../../../lib/types";
import { ReviewVerdict } from "./ReviewVerdict";

function makeFinding(overrides: Partial<ReviewFinding>): ReviewFinding {
  return {
    id: "finding-1",
    anchored: true,
    category: "correctness",
    claim: "claim",
    file: "src/app.ts",
    line: 2,
    severity: "warning",
    title: "title",
    ...overrides,
  };
}

describe("ReviewVerdict", () => {
  test("lists only present categories in fixed order with security first", () => {
    const review: ReviewDocument = {
      findings: [
        makeFinding({ id: "f1", severity: "nitpick", category: "security" }),
        makeFinding({ id: "f2", severity: "warning", category: "tests" }),
        makeFinding({ id: "f3", severity: "warning", category: "correctness" }),
        makeFinding({ id: "f4", severity: "warning", category: "correctness" }),
      ],
      verdict: { safeToMerge: true, summary: "Safe with notes." },
    };
    render(<ReviewVerdict review={review} />);

    expect(screen.getByText("Safe to merge")).toBeDefined();
    expect(screen.getByText(/3 warnings · 1 nitpick/)).toBeDefined();
    expect(screen.getByText("Safe with notes.")).toBeDefined();

    const security = screen.getByText("1 security");
    const correctness = screen.getByText("2 correctness");
    const tests = screen.getByText("1 tests");
    expect(security.querySelector("svg")).not.toBeNull();
    expect(correctness.querySelector("svg")).toBeNull();
    expect(
      security.compareDocumentPosition(correctness) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      correctness.compareDocumentPosition(tests) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText(/design/)).toBeNull();
    expect(screen.queryByText(/architecture/)).toBeNull();
    expect(screen.queryByText(/conventions/)).toBeNull();
  });

  test("omits the category row when there are no findings", () => {
    render(
      <ReviewVerdict
        review={{
          findings: [],
          verdict: { safeToMerge: true, summary: "Clean." },
        }}
      />,
    );
    expect(screen.queryByText(/correctness|security|tests/)).toBeNull();
  });
});
