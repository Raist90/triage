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
    category: "correctness",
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
      findings={findings}
      comments={comments}
      pending={pending}
    />,
  );
}

describe("PublishDraft", () => {
  test("an outdated submitted comment does not count as published", () => {
    // The server skips a finding only while its marker is anchored on the
    // current diff, so an outdated comment hands the finding back.
    renderDraft({
      findings: [finding("f1")],
      comments: [makeInlineComment({ findingID: "f1", outdated: true })],
      pending: false,
    });

    expect(
      screen.getByRole("button", { name: "Publish 1 finding" }),
    ).toBeDefined();
  });

  test("a pending draft's comment is not published and the count matches the server", () => {
    // Replace rebuilds the draft from findings without an anchored submitted
    // marker: the pending draft's own comment is recreated, while the outdated
    // submitted one is published again at its current line.
    renderDraft({
      findings: [finding("f1"), finding("f2")],
      comments: [
        makeInlineComment({ id: 1, findingID: "f1", pending: true }),
        makeInlineComment({ id: 2, findingID: "f2", outdated: true }),
      ],
      pending: true,
    });

    expect(
      screen.getByRole("button", { name: "Replace draft (2)" }),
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

  test("dismissed findings are excluded from the publish count", () => {
    renderDraft({
      findings: [
        finding("f1"),
        { ...finding("f2"), dismissed: true },
        { ...finding("f3"), severity: "praise" },
      ],
      comments: [],
      pending: false,
    });

    expect(
      screen.getByRole("button", { name: "Publish 1 finding" }),
    ).toBeDefined();
  });

  test("when every finding is dismissed there is no publish control", () => {
    renderDraft({
      findings: [{ ...finding("f1"), dismissed: true }],
      comments: [],
      pending: false,
    });

    expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
  });
});
