import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import * as actualApi from "../../lib/api";
import type { PR, PRListResponse } from "../../lib/types";
import { makePR } from "../../test/fixtures";
import { activateTestQuery } from "../../test/render";
import { prKey } from "./deck";
import type { DisplayedPRList } from "./prListState";

const getPRs = mock(async (): Promise<PRListResponse> => listResponse());

mock.module("../../lib/api", () => ({
  ...actualApi,
  getPRs,
}));

const {
  applyPRPatch,
  clearPROverlay,
  getPROverlays,
  settlePROverlay,
  updatePRLists,
} = await import("./prOverlays");
const { forgetUpdatedPR, markPRUpdated } = await import("./prUpdates");
const {
  acceptPendingPRList,
  beginPRListRead,
  pendingListQueryKey,
  prListChangeCount,
  prListLayoutChangeCount,
  prListPendingChangeCount,
  prListQueryKey,
  receivePRList,
  refreshPRLists,
} = await import("./prListState");

const older = makePR({
  number: 1,
  title: "Older",
  author: "viewer",
  viewerLogin: "viewer",
  updatedAt: "2026-06-15T10:00:00Z",
});
const newer = makePR({
  number: 2,
  title: "Newer",
  author: "viewer",
  viewerLogin: "viewer",
  updatedAt: "2026-06-15T11:00:00Z",
});

function listResponse(
  prs: PR[] = [older, newer],
  extra: Partial<PRListResponse> = {},
): PRListResponse {
  return { prs, viewer: { login: "viewer", name: "Viewer" }, ...extra };
}

function clientWith(response = listResponse()): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData(prListQueryKey("all"), response);
  return client;
}

function clientWithActiveList(response = listResponse()): {
  client: QueryClient;
  stop: () => void;
} {
  const client = clientWith(response);
  const stop = activateTestQuery(client, prListQueryKey("all"), response);
  return { client, stop };
}

beforeEach(() => {
  getPRs.mockReset();
  getPRs.mockImplementation(async () => listResponse());
});

afterAll(() => {
  mock.module("../../lib/api", () => actualApi);
});

describe("PR list snapshots", () => {
  test("a same-order background answer updates fields in place", () => {
    const client = clientWith();
    const renamed = { ...newer, title: "Renamed" };
    const result = receivePRList(
      client,
      "all",
      listResponse([older, renamed]),
      "background",
      beginPRListRead(),
    );
    expect(result).toBe("applied");
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
    ).toContainEqual(renamed);
    expect(
      client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
    ).toBeNull();
  });

  test("a reordered background answer is held until accepted", () => {
    const client = clientWith();
    const bumped = { ...older, updatedAt: "2026-06-15T12:00:00Z" };
    const next = listResponse([newer, bumped]);
    const result = receivePRList(
      client,
      "all",
      next,
      "background",
      beginPRListRead(),
    );
    expect(result).toBe("held");
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
    ).toEqual([bumped, newer]);
    expect(client.getQueryData(pendingListQueryKey("all"))).toBe(next);
    expect(prListChangeCount(listResponse(), next, "all", true)).toBe(2);

    expect(acceptPendingPRList(client, "all")).toBe(true);
    expect(client.getQueryData<PRListResponse>(prListQueryKey("all"))).toEqual(
      next,
    );
    expect(
      client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
    ).toBeNull();
  });

  test("an entering or leaving row does not count every shifted index", () => {
    const client = clientWith();
    const extra = makePR({
      number: 3,
      title: "Extra",
      author: "viewer",
      viewerLogin: "viewer",
      updatedAt: "2026-06-15T12:00:00Z",
    });
    expect(
      prListChangeCount(
        listResponse(),
        listResponse([older, newer, extra]),
        "all",
        true,
      ),
    ).toBe(1);
    expect(
      prListChangeCount(
        listResponse([older, newer, extra]),
        listResponse(),
        "all",
        true,
      ),
    ).toBe(1);
    client.clear();
  });

  test("a replace answer changes order immediately and drops pending", () => {
    const client = clientWith();
    const bumped = { ...older, updatedAt: "2026-06-15T12:00:00Z" };
    const pending = listResponse([newer, bumped]);
    receivePRList(client, "all", pending, "background", beginPRListRead());
    const manual = { ...bumped, title: "Manual" };
    const result = receivePRList(
      client,
      "all",
      listResponse([manual]),
      "replace",
      beginPRListRead(),
    );
    expect(result).toBe("applied");
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
    ).toEqual([manual]);
    expect(
      client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
    ).toBeNull();
  });

  test("an older read answer cannot overwrite a newer one", () => {
    const client = clientWith();
    const olderSeq = beginPRListRead();
    const newerSeq = beginPRListRead();
    const fresh = listResponse([{ ...newer, title: "Fresh" }, older]);
    expect(receivePRList(client, "all", fresh, "background", newerSeq)).toBe(
      "applied",
    );
    expect(
      receivePRList(
        client,
        "all",
        listResponse([{ ...newer, title: "Stale" }, older]),
        "background",
        olderSeq,
      ),
    ).toBe("stale");
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs[0].title,
    ).toBe("Fresh");
  });

  test("an older replace cannot overwrite a newer replace", () => {
    const client = clientWith();
    const olderSeq = beginPRListRead();
    const newerSeq = beginPRListRead();
    const fresh = { ...newer, title: "Fresh replace" };
    expect(
      receivePRList(
        client,
        "all",
        listResponse([fresh, older]),
        "replace",
        newerSeq,
      ),
    ).toBe("applied");
    const stale = { ...newer, title: "Stale replace" };
    expect(
      receivePRList(
        client,
        "all",
        listResponse([stale, older]),
        "replace",
        olderSeq,
      ),
    ).toBe("stale");
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs[0].title,
    ).toBe("Fresh replace");
  });

  test("a manual replace supersedes a newer background answer", () => {
    const client = clientWith();
    const bumped = { ...older, updatedAt: "2026-06-15T12:00:00Z" };
    const manualSeq = beginPRListRead();
    const backgroundSeq = beginPRListRead();
    const background = listResponse([newer, bumped]);
    expect(
      receivePRList(client, "all", background, "background", backgroundSeq),
    ).toBe("held");
    const manual = { ...newer, title: "Manual" };
    expect(
      receivePRList(
        client,
        "all",
        listResponse([manual, older]),
        "replace",
        manualSeq,
      ),
    ).toBe("applied");
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
    ).toEqual([manual, older]);
    expect(
      client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
    ).toBeNull();
  });
});

describe("linked stack change counting", () => {
  const stackBase = makePR({
    number: 10,
    title: "Stack base",
    author: "viewer",
    viewerLogin: "viewer",
    branch: "feat/base",
    baseBranch: "main",
    defaultBranch: "main",
    updatedAt: "2026-06-15T10:00:00Z",
  });
  const stackChild = makePR({
    number: 11,
    title: "Stack child",
    author: "viewer",
    viewerLogin: "viewer",
    branch: "feat/child",
    baseBranch: "feat/base",
    defaultBranch: "main",
    updatedAt: "2026-06-15T11:00:00Z",
  });
  const unrelated = makePR({
    number: 12,
    title: "Unrelated",
    author: "viewer",
    viewerLogin: "viewer",
    branch: "feat/other",
    baseBranch: "main",
    defaultBranch: "main",
    updatedAt: "2026-06-15T09:00:00Z",
  });
  const looseChild = { ...stackChild, baseBranch: "main" };

  test("counts only the member that joins or leaves a stack", () => {
    const flat = listResponse([stackBase, looseChild, unrelated]);
    const stacked = listResponse([stackBase, stackChild, unrelated]);
    expect(prListChangeCount(flat, stacked, "all", true)).toBe(1);
    expect(prListChangeCount(stacked, flat, "all", true)).toBe(1);
  });

  test("counts a retargeted base branch once", () => {
    const stacked = listResponse([stackBase, stackChild, unrelated]);
    const retargeted = listResponse([stackBase, looseChild, unrelated]);
    expect(prListChangeCount(stacked, retargeted, "all", true)).toBe(1);
  });

  test("counts a changed link target and the row it links to", () => {
    const sibling = makePR({
      number: 13,
      title: "Second parent",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/base",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T08:00:00Z",
    });
    const before = listResponse([stackBase, stackChild, unrelated]);
    const after = listResponse([stackBase, stackChild, unrelated, sibling]);
    expect(prListChangeCount(before, after, "all", true)).toBe(2);
  });

  test("ignores raw order moves inside a stack the rendering already hides", () => {
    const before = listResponse([stackBase, stackChild]);
    const bumped = { ...stackBase, updatedAt: "2026-06-15T12:00:00Z" };
    const after = listResponse([bumped, stackChild]);
    expect(prListChangeCount(before, after, "all", true)).toBe(0);
    expect(prListChangeCount(before, after, "all", false)).toBe(2);
  });
});

describe("per-repository layout scopes", () => {
  const webParent = makePR({
    repo: "acme/web",
    number: 20,
    title: "Web parent",
    author: "viewer",
    viewerLogin: "viewer",
    branch: "feat/shared",
    baseBranch: "main",
    defaultBranch: "main",
    updatedAt: "2026-06-15T10:00:00Z",
  });
  const apiParent = makePR({
    repo: "acme/api",
    number: 21,
    title: "API parent",
    headRepo: "acme/web",
    author: "viewer",
    viewerLogin: "viewer",
    branch: "feat/shared",
    baseBranch: "main",
    defaultBranch: "main",
    updatedAt: "2026-06-15T10:00:00Z",
  });
  const webChild = makePR({
    repo: "acme/web",
    number: 22,
    title: "Web child",
    author: "viewer",
    viewerLogin: "viewer",
    branch: "feat/child",
    baseBranch: "feat/shared",
    defaultBranch: "main",
    updatedAt: "2026-06-15T11:00:00Z",
  });
  // Combined, the child has two parents, so it is not stacked; narrowed to
  // acme/web only one parent remains and the stack appears.
  const incomplete = listResponse([webParent, apiParent, webChild], {
    incompleteRepos: [{ repo: "acme/web", status: "failed" }],
  });
  const complete = listResponse([webParent, apiParent, webChild]);

  test("a scoped stack change holds even when the combined order is unchanged", () => {
    expect(prListChangeCount(incomplete, complete, "all", true)).toBe(0);
    expect(prListLayoutChangeCount(incomplete, complete, "all", true)).toBe(1);
    // Without linked targets the deck has no stacks, so no scope can change.
    expect(prListLayoutChangeCount(incomplete, complete, "all", false)).toBe(0);

    const client = clientWith();
    const result = receivePRList(
      client,
      "all",
      complete,
      "background",
      beginPRListRead(),
    );
    expect(result).toBe("held");
    expect(client.getQueryData(pendingListQueryKey("all"))).toEqual(complete);
  });

  test("reports the largest per-repository count when two scopes change", () => {
    const webShared = makePR({
      repo: "acme/web",
      number: 40,
      title: "Web shared",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/shared",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const webSharedFromApi = makePR({
      repo: "acme/api",
      number: 41,
      title: "Web shared from API",
      headRepo: "acme/web",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/shared",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const webChildOne = makePR({
      repo: "acme/web",
      number: 42,
      title: "Web first child",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/one",
      baseBranch: "feat/shared",
      defaultBranch: "main",
      updatedAt: "2026-06-15T11:00:00Z",
    });
    const webChildTwo = makePR({
      repo: "acme/web",
      number: 43,
      title: "Web second child",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/two",
      baseBranch: "feat/shared",
      defaultBranch: "main",
      updatedAt: "2026-06-15T12:00:00Z",
    });
    const docsShared = makePR({
      repo: "acme/docs",
      number: 44,
      title: "Docs shared",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/docs",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    const docsSharedFromApi = makePR({
      repo: "acme/api",
      number: 45,
      title: "Docs shared from API",
      headRepo: "acme/docs",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/docs",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    const docsChild = makePR({
      repo: "acme/docs",
      number: 46,
      title: "Docs child",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/docs-child",
      baseBranch: "feat/docs",
      defaultBranch: "main",
      updatedAt: "2026-06-15T13:00:00Z",
    });
    const prs = [
      webShared,
      webSharedFromApi,
      webChildOne,
      webChildTwo,
      docsShared,
      docsSharedFromApi,
      docsChild,
    ];
    const held = listResponse(prs, {
      incompleteRepos: [
        { repo: "acme/web", status: "failed" },
        { repo: "acme/docs", status: "failed" },
      ],
    });
    const fresh = listResponse(prs);
    // Both children have two parents in the combined deck, so no stack shows
    // there. Narrowed to acme/web the base keeps its position and both
    // children change (count 2); narrowed to acme/docs the base keeps its
    // position and its child changes (count 1). The banner reports the
    // largest scope.
    expect(prListChangeCount(held, fresh, "all", true)).toBe(0);
    expect(prListLayoutChangeCount(held, fresh, "all", true)).toBe(2);
    // A repository scope counts only its own changes; the combined deck
    // reports the largest repository count.
    expect(prListPendingChangeCount(held, fresh, "all", "acme/web", true)).toBe(
      2,
    );
    expect(
      prListPendingChangeCount(held, fresh, "all", "acme/docs", true),
    ).toBe(1);
    expect(prListPendingChangeCount(held, fresh, "all", null, true)).toBe(2);
  });

  test("an applied background answer replaces the stale accepted fields", () => {
    const api = makePR({
      repo: "acme/api",
      number: 30,
      title: "API row",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/api",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    const displayed = listResponse([older, newer, api], {
      incompleteRepos: [{ repo: "acme/api", status: "failed" }],
    });
    const client = clientWith();
    client.setQueryData(prListQueryKey("all"), {
      ...displayed,
      layout: displayed,
    });
    const fresh = listResponse([older, newer, api], {
      viewer: { login: "viewer", name: "Renamed Viewer" },
    });
    expect(
      receivePRList(client, "all", fresh, "background", beginPRListRead()),
    ).toBe("applied");
    const data = client.getQueryData<DisplayedPRList>(prListQueryKey("all"));
    expect(data?.layout).toBeUndefined();
    expect(data?.incompleteRepos).toBeUndefined();
    expect(data?.viewer.name).toBe("Renamed Viewer");
    expect(client.getQueryData(pendingListQueryKey("all"))).toBeNull();
  });
});

describe("refreshPRLists", () => {
  test("applies a same-order answer and clears any pending snapshot", async () => {
    const { client, stop } = clientWithActiveList();
    try {
      const renamed = { ...newer, title: "Renamed" };
      getPRs.mockImplementationOnce(async () => listResponse([older, renamed]));
      await refreshPRLists(client);
      expect(getPRs).toHaveBeenCalledWith({
        tab: "all",
        repo: null,
        refresh: true,
      });
      expect(
        client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
      ).toEqual([older, renamed]);
      expect(
        client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
      ).toBeNull();
    } finally {
      stop();
    }
  });

  test("holds a reordered answer until accepted", async () => {
    const { client, stop } = clientWithActiveList();
    try {
      const bumped = { ...older, updatedAt: "2026-06-15T12:00:00Z" };
      const next = listResponse([newer, bumped]);
      getPRs.mockImplementationOnce(async () => next);
      await refreshPRLists(client);
      expect(
        client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
      ).toEqual([bumped, newer]);
      expect(
        client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
      ).toEqual(next);
    } finally {
      stop();
    }
  });

  test("a stale answer cannot overwrite a newer refresh", async () => {
    const { client, stop } = clientWithActiveList();
    try {
      const first = Promise.withResolvers<PRListResponse>();
      const second = Promise.withResolvers<PRListResponse>();
      getPRs
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise);
      const slow = refreshPRLists(client);
      const fast = refreshPRLists(client);
      const fresh = { ...newer, title: "Fresh" };
      second.resolve(listResponse([fresh, older]));
      await fast;
      const stale = { ...newer, title: "Stale" };
      first.resolve(listResponse([stale, older]));
      await slow;
      expect(
        client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
      ).toEqual([fresh, older]);
      expect(
        client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
      ).toBeNull();
    } finally {
      stop();
    }
  });

  test("a failed background answer is swallowed and keeps the displayed list", async () => {
    const { client, stop } = clientWithActiveList();
    try {
      getPRs.mockImplementationOnce(async () => {
        throw new Error("offline");
      });
      await refreshPRLists(client);
      expect(
        client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
      ).toEqual([older, newer]);
      expect(
        client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
      ).toBeUndefined();
    } finally {
      stop();
    }
  });
});

describe("PR overlays", () => {
  test("a merge retains the displayed row until accepting a pending refresh", () => {
    const client = clientWith();
    client.setQueryData(["pr", older.repo, older.number], {
      pr: older,
      context: [],
    });
    const bumped = { ...older, updatedAt: "2026-06-15T12:00:00Z" };
    receivePRList(
      client,
      "all",
      listResponse([newer, bumped]),
      "background",
      beginPRListRead(),
    );
    const key = prKey(older);
    const token = applyPRPatch(client, key, { state: "merging" });
    settlePROverlay(client, key, token);

    expect(getPROverlays(client)[key]).toBeUndefined();
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
    ).toEqual([{ ...bumped, state: "merged" }, newer]);
    expect(
      client.getQueryData<PRListResponse>(pendingListQueryKey("all"))?.prs,
    ).toEqual([newer]);
    expect(
      client.getQueryData<{ pr: PR }>(["pr", older.repo, older.number])?.pr
        .state,
    ).toBe("merged");

    acceptPendingPRList(client, "all");
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
    ).toEqual([newer]);
  });

  test("a failed action clears its overlay and restores the cached PR", () => {
    const client = clientWith();
    const key = prKey(newer);
    const token = applyPRPatch(client, key, {
      isDraft: true,
      updatedAt: "2026-06-15T13:00:00Z",
    });
    const overlay = getPROverlays(client)[key];
    expect(overlay).toMatchObject({
      patch: { isDraft: true },
    });

    clearPROverlay(client, key, token);
    expect(getPROverlays(client)[key]).toBeUndefined();
    expect(
      client
        .getQueryData<PRListResponse>(prListQueryKey("all"))
        ?.prs.find((pr) => prKey(pr) === key),
    ).toEqual(newer);
  });

  test("an older settle token cannot clear a newer action", () => {
    const client = clientWith();
    const key = prKey(newer);
    const first = applyPRPatch(client, key, { isDraft: true });
    const second = applyPRPatch(client, key, { title: "Second" });
    settlePROverlay(client, key, first);
    expect(getPROverlays(client)[key]?.token).toBe(second);
    expect(
      client
        .getQueryData<PRListResponse>(prListQueryKey("all"))
        ?.prs.find((pr) => prKey(pr) === key)?.title,
    ).toBe("Newer");

    clearPROverlay(client, key, first);
    expect(getPROverlays(client)[key]?.token).toBe(second);
  });

  test("a remote merged child marks its cached open parent updated", () => {
    const parent = makePR({
      number: 30,
      branch: "feat/base",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const child = makePR({
      number: 31,
      branch: "feat/child",
      baseBranch: "feat/base",
      defaultBranch: "main",
      updatedAt: "2026-06-15T11:00:00Z",
    });
    const client = clientWith(listResponse([parent, child]));
    client.setQueryData(["pr", parent.repo, parent.number], {
      pr: parent,
      context: [],
    });
    updatePRLists(client, prKey(child), { state: "merged" });
    expect(client.getQueryData<Record<string, true>>(["pr-updated"])).toEqual({
      [prKey(parent)]: true,
    });
  });

  test("a background answer with a merged child marks its cached open parent updated", () => {
    const parent = makePR({
      number: 30,
      branch: "feat/base",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const child = makePR({
      number: 31,
      branch: "feat/child",
      baseBranch: "feat/base",
      defaultBranch: "main",
      updatedAt: "2026-06-15T11:00:00Z",
    });
    const client = clientWith(listResponse([parent, child]));
    client.setQueryData(["pr", parent.repo, parent.number], {
      pr: parent,
      context: [],
    });
    receivePRList(
      client,
      "all",
      listResponse([parent, { ...child, state: "merged" }]),
      "background",
      beginPRListRead(),
    );
    expect(client.getQueryData<Record<string, true>>(["pr-updated"])).toEqual({
      [prKey(parent)]: true,
    });
  });

  test("a replace answer with a merged child marks its cached open parent updated", () => {
    const parent = makePR({
      number: 30,
      branch: "feat/base",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const child = makePR({
      number: 31,
      branch: "feat/child",
      baseBranch: "feat/base",
      defaultBranch: "main",
      updatedAt: "2026-06-15T11:00:00Z",
    });
    const client = clientWith(listResponse([parent, child]));
    client.setQueryData(["pr", parent.repo, parent.number], {
      pr: parent,
      context: [],
    });
    receivePRList(
      client,
      "all",
      listResponse([parent, { ...child, state: "merged" }]),
      "replace",
      beginPRListRead(),
    );
    expect(client.getQueryData<Record<string, true>>(["pr-updated"])).toEqual({
      [prKey(parent)]: true,
    });
  });

  test("leaving a flagged PR reconciles its held row from the fresh pending list", () => {
    const client = clientWith(listResponse([older, newer]));
    const key = prKey(newer);
    const freshNewer = {
      ...newer,
      title: "Fresh from GitHub",
      headSHA: "freshhead",
      updatedAt: "2026-06-15T13:00:00Z",
    };
    client.setQueryData<PRListResponse>(pendingListQueryKey("all"), {
      prs: [older, freshNewer],
      viewer: { login: "viewer", name: "Viewer" },
    });
    markPRUpdated(client, key);

    forgetUpdatedPR(client, key);

    expect(
      client.getQueryData<Record<string, true>>(["pr-updated"])?.[key],
    ).toBeUndefined();
    expect(
      client
        .getQueryData<PRListResponse>(prListQueryKey("all"))
        ?.prs.find((pr) => prKey(pr) === key),
    ).toMatchObject({
      title: "Fresh from GitHub",
      headSHA: "freshhead",
      updatedAt: "2026-06-15T13:00:00Z",
    });
  });

  test("leaving a flagged PR reconciles rows inside a held layout", () => {
    const key = prKey(newer);
    const freshNewer = {
      ...newer,
      title: "Fresh from GitHub",
      headSHA: "freshhead",
      updatedAt: "2026-06-15T13:00:00Z",
    };
    const layout = {
      ...listResponse([older, { ...newer, title: "Layout snapshot" }]),
      viewer: { login: "layout-viewer", name: "Layout Viewer" },
    };
    const client = clientWith();
    client.setQueryData<DisplayedPRList>(prListQueryKey("all"), {
      ...listResponse([older, newer]),
      layout,
    });
    client.setQueryData<PRListResponse>(pendingListQueryKey("all"), {
      prs: [older, freshNewer],
      viewer: { login: "viewer", name: "Viewer" },
    });
    markPRUpdated(client, key);

    forgetUpdatedPR(client, key);

    const reconciled = client.getQueryData<DisplayedPRList>(
      prListQueryKey("all"),
    );
    expect(reconciled?.layout).toBeDefined();
    expect(reconciled?.viewer).toEqual({ login: "viewer", name: "Viewer" });
    expect(reconciled?.layout?.viewer).toEqual({
      login: "layout-viewer",
      name: "Layout Viewer",
    });
    const expectedRow = {
      title: "Fresh from GitHub",
      headSHA: "freshhead",
      updatedAt: "2026-06-15T13:00:00Z",
    };
    expect(reconciled?.prs.find((pr) => prKey(pr) === key)).toMatchObject(
      expectedRow,
    );
    expect(
      reconciled?.layout?.prs.find((pr) => prKey(pr) === key),
    ).toMatchObject(expectedRow);
  });
});
