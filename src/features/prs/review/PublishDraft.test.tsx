import { describe, expect, test } from "bun:test";
import { screen } from "@testing-library/react";
import type { InlineComment, ReviewFinding } from "../../../lib/types";
import { makeInlineComment } from "../../../test/fixtures";
import { renderWithQuery } from "../../../test/render";
import { PublishDraft } from "./PublishDraft";

function finding(id: string): ReviewFinding {
  return {
    id,
    anchored: true,
    category: "risk",
    claim: "The early return skips commit.",
    file: "src/app.ts",
    line: 2,
    severity: "warning",
    title: id,
  };
}

function renderDraft({
  findings,
  comments,
  pending,
}: {
  findings: ReviewFinding[];
  comments: InlineComment[];
  pending: boolean;
}) {
  return renderWithQuery(
    <PublishDraft
      repo="acme/web"
      number={42}
      actionID="review-1"
      findings={findings}
      comments={comments}
      pending={pending}
    />,
  );
}

describe("PublishDraft", () => {
  test("an outdated submitted comment still counts as published", () => {
    // The server skips a finding with any marker comment, so the client must
    // not offer a publish the server would refuse.
    const { container } = renderDraft({
      findings: [finding("f1")],
      comments: [makeInlineComment({ findingID: "f1", outdated: true })],
      pending: false,
    });

    expect(container.textContent).toBe("");
  });

  test("a pending draft's comment is not published and the count matches the server", () => {
    // Replace rebuilds the draft from findings without a submitted marker:
    // the pending draft's own comment is recreated, the outdated submitted
    // one is skipped.
    renderDraft({
      findings: [finding("f1"), finding("f2")],
      comments: [
        makeInlineComment({ id: 1, findingID: "f1", pending: true }),
        makeInlineComment({ id: 2, findingID: "f2", outdated: true }),
      ],
      pending: true,
    });

    expect(
      screen.getByRole("button", { name: "Replace draft (1)" }),
    ).toBeDefined();
  });

  test("a pending draft with nothing to publish only offers discard", () => {
    renderDraft({
      findings: [finding("f1")],
      comments: [makeInlineComment({ findingID: "f1" })],
      pending: true,
    });

    expect(screen.queryByRole("button", { name: /Replace draft/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Discard draft" })).toBeDefined();
  });
});
