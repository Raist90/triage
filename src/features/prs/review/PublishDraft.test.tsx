import { afterAll, mock, describe, expect, test } from "bun:test";
import { fireEvent, waitFor, screen } from "@testing-library/react";
import { QueryObserver } from "@tanstack/react-query";
import type {
  InlineComment,
  PRListResponse,
  ReviewFinding,
} from "../../../lib/types";
import {
  makeFindings,
  makeInlineComment,
  makePR,
} from "../../../test/fixtures";
import { createTestQueryClient, renderWithQuery } from "../../../test/render";
import * as api from "../../../lib/api";
const onPublished = mock(() => {});
const getPRs = mock(async (): Promise<PRListResponse> => ({
  prs: [],
  viewer: { login: "viewer", name: "Viewer" },
}));
const publish = mock<typeof api.publishReviewDraft>(
  async (_input: Parameters<typeof api.publishReviewDraft>[0]) => {
    void _input;
    throw new Error("Publish failed");
  },
);
const discard = mock(
  async (_input: Parameters<typeof api.discardReviewDraft>[0]) => {
    void _input;
    return { cleared: 1 };
  },
);
mock.module("../../../lib/api", () => ({
  ...api,
  getPRs,
  publishReviewDraft: publish,
  discardReviewDraft: discard,
}));
afterAll(() => {
  mock.module("../../../lib/api", () => api);
});
const { PublishDraft } = await import("./PublishDraft");
const { pendingListQueryKey, prListQueryKey } = await import("../prListState");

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
  client,
}: {
  findings: ReviewFinding[];
  comments: InlineComment[];
  pending: boolean;
  client?: ReturnType<typeof createTestQueryClient>;
}) {
  return renderWithQuery(
    <PublishDraft
      repo="acme/web"
      number={42}
      findings={findings}
      comments={comments}
      pending={pending}
      onPublished={onPublished}
    />,
    { client },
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
      screen.getByRole("button", { name: "Add 1 finding to draft" }),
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
});

test("adding a short review hands the server comment count to the form", async () => {
  publish.mockResolvedValueOnce({ ok: true, reviewID: 12, comments: 2 });
  renderDraft({ findings: makeFindings(3), comments: [], pending: false });
  fireEvent.click(screen.getByText("Add 3 findings to draft"));
  await waitFor(() => expect(onPublished).toHaveBeenCalledWith(2));
});

test("counts all eligible findings across files", () => {
  renderDraft({ findings: makeFindings(), comments: [], pending: false });
  expect(
    screen.getByRole("button", { name: "Add all 12 findings to draft" }),
  ).toBeDefined();
});
test("excludes praise and live submitted markers from the draft count", () => {
  const findings = makeFindings();
  findings[0].severity = "praise";
  renderDraft({
    findings,
    comments: [1, 2].map((i) =>
      makeInlineComment({ id: i, findingID: findings[i].id }),
    ),
    pending: false,
  });
  expect(
    screen.getByRole("button", { name: "Add 9 findings to draft" }),
  ).toBeDefined();
});
test("no action for an empty draft without eligible findings", () => {
  expect(
    renderDraft({ findings: [], comments: [], pending: false }).container
      .textContent,
  ).toBe("");
});

test("publishing never silently replaces and errors leave an explicit retry", async () => {
  renderDraft({ findings: makeFindings(), comments: [], pending: false });
  const pending = Promise.withResolvers<never>();
  publish.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByText(/Add all/));
  expect(
    (await screen.findByText("Publishing…")).hasAttribute("disabled"),
  ).toBe(true);
  expect(publish).toHaveBeenCalledWith({
    repo: "acme/web",
    number: 42,
    replace: false,
  });
  pending.reject(new Error("Publish failed"));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Publish failed",
  );
  expect(screen.getByText(/Add all/).hasAttribute("disabled")).toBe(false);
});
test("replace and discard require separate explicit actions", async () => {
  renderDraft({ findings: makeFindings(), comments: [], pending: true });
  fireEvent.click(screen.getByText(/Replace draft/));
  await screen.findByRole("alert");
  expect(publish).toHaveBeenLastCalledWith({
    repo: "acme/web",
    number: 42,
    replace: true,
  });
  fireEvent.click(screen.getByText("Discard draft"));
  await waitFor(() =>
    expect(discard).toHaveBeenCalledWith({ repo: "acme/web", number: 42 }),
  );
});

test("publishing routes active lists through refreshPRLists", async () => {
  const older = makePR({
    number: 1,
    title: "Older",
    updatedAt: "2026-06-15T10:00:00Z",
  });
  const newer = makePR({
    number: 2,
    title: "Newer",
    updatedAt: "2026-06-15T11:00:00Z",
  });
  const displayed: PRListResponse = {
    prs: [older, newer],
    viewer: { login: "viewer", name: "Viewer" },
  };
  const reordered: PRListResponse = {
    prs: [newer, { ...older, updatedAt: "2026-06-15T12:00:00Z" }],
    viewer: { login: "viewer", name: "Viewer" },
  };
  const client = createTestQueryClient();
  client.setQueryData(prListQueryKey("all"), displayed);
  const observer = new QueryObserver(client, {
    queryKey: prListQueryKey("all"),
    queryFn: async () => displayed,
    enabled: true,
    staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => {});
  publish.mockResolvedValueOnce({ ok: true, reviewID: 12, comments: 2 });
  getPRs.mockResolvedValueOnce(reordered);
  try {
    renderDraft({
      findings: makeFindings(3),
      comments: [],
      pending: false,
      client,
    });
    fireEvent.click(screen.getByText("Add 3 findings to draft"));
    await waitFor(() =>
      expect(getPRs).toHaveBeenCalledWith({
        tab: "all",
        repo: null,
        refresh: true,
      }),
    );
    await waitFor(() =>
      expect(client.getQueryData(pendingListQueryKey("all"))).toEqual(
        reordered,
      ),
    );
    expect(client.getQueryData(prListQueryKey("all"))).toMatchObject({
      layout: displayed,
      prs: [reordered.prs[1], newer],
    });
  } finally {
    unsubscribe();
    observer.destroy();
  }
});
