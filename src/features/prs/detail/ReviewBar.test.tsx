import * as api from "../../../lib/api";
import { expect, test, spyOn } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import { makeFindings, makePR } from "../../../test/fixtures";
import { renderWithQuery } from "../../../test/render";
import { PRDetailContext } from "./PRDetailContext";
import { usePRMutations } from "./usePRMutations";
import { useReview } from "./useReview";
import { ReviewBar } from "./ReviewBar";

function Example({
  open = true,
  revision = "2026-06-15T12:00:00Z",
  stale = false,
}: {
  open?: boolean;
  revision?: string;
  stale?: boolean;
}) {
  const pr = makePR();
  const review = useReview(pr.repo, pr.number);
  const mutations = usePRMutations(pr.repo, pr.number);
  return (
    <PRDetailContext value={{ pr, review, mutations, stackBlocker: null }}>
      <button onClick={review.openPanel}>Write</button>
      <ReviewBar
        pr={pr}
        reviewArtifact={{
          action: "review",
          createdAt: revision,
          markdown: "",
          model: "model",
          promptVersion: "",
          sha: pr.headSHA,
          usage: { inputTokens: 0, outputTokens: 0, totalCostUsd: 0 },
          review: {
            findings: makeFindings(),
            verdict: { safeToMerge: true, summary: "Ready" },
          },
        }}
        previousReviews={[]}
        reviewStale={stale}
        reviewLoading={false}
        reviewError={null}
        onRetryReview={() => {}}
        onFocusFinding={() => {}}
        inlineComments={[]}
        onFocusComment={() => {}}
        open={open}
      />
    </PRDetailContext>
  );
}
test("the draft uses every file while both sections are folded and hides during writing", () => {
  const { rerender } = renderWithQuery(<Example />);
  fireEvent.click(screen.getByText("Collapse files"));
  const review = screen.getByRole("button", { name: /^Review/ });
  const conversation = screen.getByRole("button", { name: /Conversation/ });
  fireEvent.click(review);
  expect(conversation.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(conversation);
  rerender(<Example open={false} />);
  rerender(<Example />);
  expect(review.getAttribute("aria-expanded")).toBe("false");
  expect(
    screen.getByRole("button", { name: "Add all 12 findings to draft" }),
  ).toBeDefined();
  fireEvent.click(review);
  expect(screen.queryByText("Collapse files")).toBeNull();
  rerender(<Example revision="2026-06-15T13:00:00Z" />);
  expect(screen.getByText("Collapse files")).toBeDefined();
  fireEvent.click(screen.getByText("Write"));
  expect(document.activeElement).toBe(screen.getByLabelText("Draft review"));
  expect(screen.queryByText(/to draft/)).toBeNull();
});
test("stale artifacts never offer publishing", () => {
  renderWithQuery(<Example stale />);
  expect(screen.queryByText(/to draft/)).toBeNull();
});

test("successful publication focuses the draft and reports the actual inline count", async () => {
  const publish = spyOn(api, "publishReviewDraft").mockResolvedValue({
    ok: true,
    reviewID: 10,
    comments: 8,
  });
  try {
    renderWithQuery(<Example />);
    fireEvent.click(screen.getByText("Add all 12 findings to draft"));
    expect(await screen.findByText("8 inline comments")).toBeDefined();
    expect(document.activeElement).toBe(screen.getByLabelText("Draft review"));
    expect(screen.queryByText(/to draft/)).toBeNull();
    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.click(screen.getByText("Write"));
    expect(screen.queryByText("8 inline comments")).toBeNull();
  } finally {
    publish.mockRestore();
  }
});
