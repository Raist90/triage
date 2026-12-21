import { describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, within } from "@testing-library/react";
import type {
  ActionArtifact,
  InlineComment,
  ReviewDocument,
  ReviewFinding,
} from "../../../lib/types";
import { makeInlineComment, makePR } from "../../../test/fixtures";
import { renderWithQuery } from "../../../test/render";
import { ReviewSection } from "./ReviewSection";
import type { FindingDismissalController } from "./useFindingDismissal";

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
  category: "correctness",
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

function makeDismissal(
  overrides: Partial<FindingDismissalController> = {},
): FindingDismissalController {
  return {
    pendingID: null,
    error: null,
    setDismissed: () => {},
    ...overrides,
  };
}

function renderSection({
  artifact: current = artifact,
  review: currentReview = review,
  stale = false,
  loading = false,
  error = null,
  onRetry = () => {},
  onFocusFinding = () => {},
  comments = [],
  dismissal = makeDismissal(),
}: {
  artifact?: ActionArtifact | null;
  review?: ReviewDocument;
  stale?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onFocusFinding?: (finding: ReviewFinding) => void;
  comments?: InlineComment[];
  dismissal?: FindingDismissalController;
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
      comments={comments}
      onFocusFinding={onFocusFinding}
      dismissal={dismissal}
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

  test("pins a security nitpick above a blocking finding and lists it once", () => {
    const blocking: ReviewFinding = {
      ...finding,
      id: "finding-blocking",
      category: "correctness",
      severity: "blocking",
      title: "Skipped commit",
      file: "src/app.ts",
      line: 2,
    };
    const security: ReviewFinding = {
      ...finding,
      id: "finding-security",
      category: "security",
      severity: "nitpick",
      title: "Missing input bound",
      file: "src/db.ts",
      line: 9,
    };
    const onFocusFinding = mock(() => {});
    renderSection({
      review: {
        findings: [blocking, security],
        verdict: { safeToMerge: false, summary: "Needs work." },
      },
      onFocusFinding,
    });

    const securityGroup = screen.getByRole("group", { name: "Security · 1" });
    const securityRow = screen
      .getByText("Missing input bound")
      .closest("button")!;
    const blockingRow = screen.getByText("Skipped commit").closest("button")!;
    expect(
      securityRow.compareDocumentPosition(blockingRow) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getAllByText("Missing input bound")).toHaveLength(1);
    expect(within(securityGroup).getAllByRole("button")).toHaveLength(2);
    expect(
      within(securityRow).getByText("security").querySelector("svg"),
    ).not.toBeNull();
    expect(within(blockingRow).getByText("correctness")).toBeDefined();

    fireEvent.click(within(securityRow).getByText("src/db.ts:9"));
    expect(onFocusFinding).toHaveBeenCalledWith(security);
  });

  test("shows a category tag on every index row without a security group when none exist", () => {
    const second: ReviewFinding = {
      ...finding,
      id: "finding-2",
      category: "tests",
      severity: "warning",
      title: "Missing coverage",
      file: "src/app.test.ts",
      line: 4,
    };
    renderSection({
      review: {
        findings: [finding, second],
        verdict: { safeToMerge: false, summary: "Needs work." },
      },
    });

    expect(screen.queryByText(/^Security ·/)).toBeNull();
    const firstRow = screen.getByText("Skipped commit").closest("button")!;
    const secondRow = screen.getByText("Missing coverage").closest("button")!;
    expect(within(firstRow).getByText("correctness")).toBeDefined();
    expect(within(secondRow).getByText("tests")).toBeDefined();
  });

  test("a stale artifact exposes historical findings without a diff jump", () => {
    renderSection({
      stale: true,
      artifact: { ...artifact, sha: "0000000000000", review },
    });
    expect(screen.getByText(/older commit/)).toBeDefined();
    expect(screen.getByText("Skipped commit").closest("details")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Skipped commit/ })).toBeNull();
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
        dismissal={makeDismissal()}
      />,
    );
    expect(
      screen.getByText(/Ask your harness to run a Triage review/),
    ).toBeDefined();
    expect(screen.queryByText(/via MCP/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Start review/ })).toBeNull();
  });

  test("each active index row has a jump button and a separate dismiss button", () => {
    const setDismissed = mock(() => {});
    renderSection({ dismissal: makeDismissal({ setDismissed }) });
    const row = screen.getByText("Skipped commit").closest("div")!;
    expect(within(row).getAllByRole("button")).toHaveLength(2);

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss finding Skipped commit" }),
    );
    expect(setDismissed).toHaveBeenCalledWith("finding-1", true);
  });

  test("dismissed findings leave the index for the collapsed group and can restore", () => {
    const setDismissed = mock(() => {});
    const dismissedFinding: ReviewFinding = {
      ...finding,
      dismissed: true,
      title: "Skipped commit",
    };
    renderSection({
      review: {
        findings: [dismissedFinding],
        verdict: { safeToMerge: false, summary: "One blocking finding." },
      },
      dismissal: makeDismissal({ setDismissed }),
    });

    expect(screen.queryByRole("button", { name: /src\/app\.ts:2/ })).toBeNull();
    expect(
      screen.getByText("No issues found in the changed code."),
    ).toBeDefined();
    const group = screen
      .getByText("Dismissed findings (1)")
      .closest("details")!;
    expect((group as HTMLDetailsElement).open).toBe(false);
    fireEvent.click(screen.getByText("Dismissed findings (1)"));
    expect(within(group).getByText("Skipped commit")).toBeDefined();
    expect(within(group).getByText("blocking")).toBeDefined();
    expect(within(group).getByText("correctness")).toBeDefined();
    fireEvent.click(within(group).getByRole("button", { name: "Restore" }));
    expect(setDismissed).toHaveBeenCalledWith("finding-1", false);
  });

  test("dismissing the last blocking finding shows a safe verdict with a changed note", () => {
    renderSection({
      review: {
        findings: [
          {
            ...finding,
            id: "blocking",
            dismissed: true,
            title: "Blocking one",
            file: "src/app.ts",
            line: 2,
          },
          {
            ...finding,
            id: "warning",
            severity: "warning",
            title: "Warning remains",
            file: "src/app.ts",
            line: 4,
          },
        ],
        verdict: {
          safeToMerge: false,
          summary: "One blocking finding.",
        },
      },
    });

    expect(screen.getByText("Safe to merge")).toBeDefined();
    expect(screen.getByText("1 warning")).toBeDefined();
    expect(screen.queryByText(/1 blocking/)).toBeNull();
    expect(
      screen.getByText("Verdict changed: a blocking finding was dismissed."),
    ).toBeDefined();
    expect(screen.getByText("Warning remains")).toBeDefined();
  });

  test("a published finding disables dismiss with the comment title; outdated does not", () => {
    renderSection({
      comments: [
        makeInlineComment({
          findingID: "finding-1",
          outdated: true,
          author: "viewer",
        }),
      ],
    });
    const enabled = screen.getByRole("button", {
      name: "Dismiss finding Skipped commit",
    });
    expect((enabled as HTMLButtonElement).disabled).toBe(false);

    renderSection({
      comments: [
        makeInlineComment({
          findingID: "finding-1",
          author: "maya",
        }),
      ],
    });
    const buttons = screen.getAllByRole("button", {
      name: "Dismiss finding Skipped commit",
    });
    const disabled = buttons[buttons.length - 1] as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    expect(disabled.title).toBe(
      "Already published in an inline comment by @maya",
    );
  });

  test("shows the dismiss error beside the finding whose control failed", () => {
    renderSection({
      dismissal: makeDismissal({
        error: {
          findingID: "finding-1",
          message: "Already has an inline review comment",
        },
      }),
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "Already has an inline review comment",
    );
  });
});
