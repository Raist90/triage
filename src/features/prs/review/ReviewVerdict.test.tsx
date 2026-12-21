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

function renderVerdict(
  review: ReviewDocument,
  verdict: ReviewDocument["verdict"] = review.verdict,
  findings: ReviewFinding[] = review.findings,
) {
  return render(
    <ReviewVerdict review={review} findings={findings} verdict={verdict} />,
  );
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
    renderVerdict(review);

    expect(screen.getByText("Safe to merge")).toBeDefined();
    expect(screen.getByText(/3 warnings · 1 nitpick/)).toBeDefined();
    expect(screen.getByText("Safe with notes.")).toBeDefined();

    const security = screen.getByText("1 security");
    const correctness = screen.getByText("2 correctness");
    const tests = screen.getByText("1 tests");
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
    renderVerdict({
      findings: [],
      verdict: { safeToMerge: true, summary: "Clean." },
    });
    expect(screen.queryByText(/correctness|security|tests/)).toBeNull();
  });

  test("shows the changed note instead of the overridden note when dismissal flipped the verdict", () => {
    const review: ReviewDocument = {
      findings: [makeFinding({ severity: "blocking", dismissed: true })],
      verdict: {
        safeToMerge: false,
        summary: "Server said safe.",
        overridden: true,
      },
    };
    renderVerdict(review, { ...review.verdict, safeToMerge: true }, [
      makeFinding({ id: "f2", severity: "warning" }),
    ]);

    expect(screen.getByText("Safe to merge")).toBeDefined();
    expect(
      screen.getByText("Verdict changed: a blocking finding was dismissed."),
    ).toBeDefined();
    expect(screen.queryByText(/Verdict corrected/)).toBeNull();
    expect(screen.getByText("1 warning")).toBeDefined();
  });

  test("keeps the overridden note when dismissal did not change the verdict", () => {
    renderVerdict({
      findings: [makeFinding({ severity: "warning" })],
      verdict: {
        safeToMerge: false,
        summary: "Server said safe.",
        overridden: true,
      },
    });

    expect(screen.getByText("Needs work")).toBeDefined();
    expect(
      screen.getByText(
        "Verdict corrected: a blocking finding cannot be safe to merge.",
      ),
    ).toBeDefined();
    expect(screen.queryByText(/Verdict changed/)).toBeNull();
  });
});
