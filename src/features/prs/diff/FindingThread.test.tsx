import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { InlineComment, ReviewFinding } from "../../../lib/types";
import { makeInlineComment } from "../../../test/fixtures";
import type { ReviewFindingsValue } from "./ReviewFindingsContext";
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

type Dismissal = NonNullable<ReviewFindingsValue["dismissal"]>;

function makeDismissal(overrides: Partial<Dismissal> = {}): Dismissal {
  return {
    pendingID: null,
    error: null,
    setDismissed: () => {},
    ...overrides,
  };
}

function renderThread(
  finding: ReviewFinding,
  {
    comments = [] as InlineComment[],
    dismissal = makeDismissal(),
  }: { comments?: InlineComment[]; dismissal?: Dismissal } = {},
) {
  return render(
    <ReviewFindingsContext value={{ stale: false, comments, dismissal }}>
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

  test("an active thread dismisses from its header", () => {
    const setDismissed = mock(() => {});
    renderThread(makeFinding({}), {
      dismissal: makeDismissal({ setDismissed }),
    });

    const button = screen.getByRole("button", { name: "Dismiss" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    expect(setDismissed).toHaveBeenCalledWith("finding-1", true);
  });

  test("a dismissed thread is a collapsed row that expands with Show and restores", () => {
    const setDismissed = mock(() => {});
    renderThread(
      makeFinding({
        dismissed: true,
        title: "Skipped commit",
        claim: "The early return skips commit.",
        suggestion: "Call commit before returning.",
      }),
      { dismissal: makeDismissal({ setDismissed }) },
    );

    expect(screen.getByText("Dismissed")).toBeDefined();
    expect(screen.queryByText("The early return skips commit.")).toBeNull();
    expect(screen.queryByText("Call commit before returning.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByText("The early return skips commit.")).toBeDefined();
    expect(screen.getByText("Call commit before returning.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Hide" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByText("The early return skips commit.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(setDismissed).toHaveBeenCalledWith("finding-1", false);
  });

  test("a published finding disables Dismiss with the comment title; outdated does not", () => {
    renderThread(makeFinding({}), {
      comments: [makeInlineComment({ findingID: "finding-1", author: "maya" })],
    });
    const disabled = screen.getByRole("button", {
      name: "Dismiss",
    }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    expect(disabled.title).toBe(
      "Already published in an inline comment by @maya",
    );

    renderThread(makeFinding({}), {
      comments: [
        makeInlineComment({
          findingID: "finding-1",
          author: "maya",
          outdated: true,
        }),
      ],
    });
    const buttons = screen.getAllByRole("button", { name: "Dismiss" });
    const enabled = buttons[buttons.length - 1] as HTMLButtonElement;
    expect(enabled.disabled).toBe(false);
  });

  test("a pending request disables the controls for that finding", () => {
    renderThread(makeFinding({}), {
      dismissal: makeDismissal({ pendingID: "finding-1" }),
    });
    expect(
      (screen.getByRole("button", { name: "Dismiss" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  test("shows the dismiss error only on the affected finding thread", () => {
    renderThread(makeFinding({}), {
      dismissal: makeDismissal({
        error: { findingID: "finding-1", message: "Too late to dismiss" },
      }),
    });
    expect(screen.getByRole("alert").textContent).toBe("Too late to dismiss");

    render(
      <ReviewFindingsContext
        value={{
          stale: false,
          comments: [],
          dismissal: makeDismissal({
            error: {
              findingID: "finding-2",
              message: "Too late to dismiss",
            },
          }),
        }}
      >
        <FindingThread finding={makeFinding({})} />
      </ReviewFindingsContext>,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});
