import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import * as actualApi from "../../lib/api";
import type { PR, PRListResponse } from "../../lib/types";
import { makePR } from "../../test/fixtures";
import { prKey } from "./deck";

const getPRs = mock(async (): Promise<PRListResponse> => listResponse());

mock.module("../../lib/api", () => ({
  ...actualApi,
  getPRs,
}));

const { applyPRPatch, clearPROverlay, getPROverlays, settlePROverlay } =
  await import("./prOverlays");
const {
  acceptPendingPRList,
  beginPRListRead,
  pendingListQueryKey,
  prListChangeCount,
  prListQueryKey,
  receivePRList,
  refreshAfterMerge,
  refreshPRLists,
} = await import("./prListState");
const { getRefreshingKeys } = await import("./prSettled");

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

function listResponse(prs: PR[] = [older, newer]): PRListResponse {
  return { prs, viewer: { login: "viewer", name: "Viewer" } };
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
  const observer = new QueryObserver(client, {
    queryKey: prListQueryKey("all"),
    queryFn: async () => response,
    enabled: true,
    staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => {});
  return {
    client,
    stop: () => {
      unsubscribe();
      observer.destroy();
    },
  };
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
    ).toEqual([older, newer]);
    expect(client.getQueryData(pendingListQueryKey("all"))).toBe(next);
    expect(prListChangeCount(listResponse(), next, "all")).toBe(2);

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
      ),
    ).toBe(1);
    expect(
      prListChangeCount(
        listResponse([older, newer, extra]),
        listResponse(),
        "all",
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

describe("refreshAfterMerge", () => {
  test("skeletons only the stack component and patches its rows directly", async () => {
    const parent = makePR({
      number: 10,
      title: "Parent",
      branch: "feat/base",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T11:00:00Z",
    });
    const child = makePR({
      number: 11,
      title: "Child",
      branch: "feat/child",
      baseBranch: "feat/base",
      defaultBranch: "main",
      updatedAt: "2026-06-15T10:30:00Z",
    });
    const unrelated = makePR({
      number: 12,
      title: "Unrelated",
      branch: "fix/other",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    const { client, stop } = clientWithActiveList(
      listResponse([parent, unrelated]),
    );
    const freshParent: PR = { ...parent, mergeable: "conflicting" };
    const freshUnrelated = {
      ...unrelated,
      updatedAt: "2026-06-15T13:00:00Z",
    };
    const pending = Promise.withResolvers<PRListResponse>();
    getPRs.mockImplementationOnce(() => pending.promise);
    try {
      const refresh = refreshAfterMerge(client, { ...child, state: "merged" });
      await Promise.resolve();
      expect([...getRefreshingKeys(client)]).toEqual([prKey(parent)]);
      pending.resolve(listResponse([freshUnrelated, freshParent]));
      await refresh;
      expect(getRefreshingKeys(client).size).toBe(0);
      expect(
        client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
      ).toEqual([freshParent, unrelated]);
      expect(
        client.getQueryData<PRListResponse>(pendingListQueryKey("all"))?.prs,
      ).toEqual([freshUnrelated, freshParent]);
    } finally {
      stop();
    }
  });

  test("a default-branch merge replaces every active list", async () => {
    const merged = makePR({
      number: 13,
      baseBranch: "main",
      defaultBranch: "main",
      state: "merged",
    });
    const reordered = listResponse([newer, older]);
    const { client, stop } = clientWithActiveList();
    getPRs.mockImplementationOnce(async () => reordered);
    try {
      await refreshAfterMerge(client, merged);
      expect(
        client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
      ).toEqual([newer, older]);
      expect(
        client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
      ).toBeNull();
    } finally {
      stop();
    }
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
      ).toEqual([older, newer]);
      expect(
        client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
      ).toEqual(next);
    } finally {
      stop();
    }
  });

  test("replace applies a reordered answer immediately", async () => {
    const { client, stop } = clientWithActiveList();
    try {
      const bumped = { ...older, updatedAt: "2026-06-15T12:00:00Z" };
      const next = listResponse([newer, bumped]);
      getPRs.mockImplementationOnce(async () => next);
      await refreshPRLists(client, { replace: true });
      expect(
        client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
      ).toEqual([newer, bumped]);
      expect(
        client.getQueryData<PRListResponse>(pendingListQueryKey("all")),
      ).toBeNull();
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
    ).toEqual([{ ...older, state: "merged" }, newer]);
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
});
