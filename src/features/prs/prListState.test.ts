import { beforeEach, describe, expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import type { PR, PRListResponse } from "../../lib/types";
import { makePR } from "../../test/fixtures";
import { prKey } from "./deck";
import {
  applyPRPatch,
  applyPRRemoval,
  clearPROverlay,
  settlePROverlay,
  usePROverlayStore,
} from "./prOverlays";
import {
  acceptPendingPRList,
  beginPRListRead,
  pendingListQueryKey,
  prListChangeCount,
  prListQueryKey,
  receivePRList,
} from "./prListState";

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

beforeEach(() => {
  usePROverlayStore.setState({ overlays: {} });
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
});

describe("PR overlays", () => {
  test("a settled removal leaves neither the displayed list nor pending snapshot with the PR", () => {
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
    const token = applyPRRemoval(key, { state: "merged" });
    settlePROverlay(client, key, token);

    expect(usePROverlayStore.getState().overlays[key]).toBeUndefined();
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))?.prs,
    ).toEqual([newer]);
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
    const token = applyPRPatch(key, {
      isDraft: true,
      updatedAt: "2026-06-15T13:00:00Z",
    });
    expect(
      usePROverlayStore.getState().overlays[key]?.kind === "patch" &&
        usePROverlayStore.getState().overlays[key],
    ).toMatchObject({ patch: { isDraft: true } });

    clearPROverlay(key, token);
    expect(usePROverlayStore.getState().overlays[key]).toBeUndefined();
    expect(
      client
        .getQueryData<PRListResponse>(prListQueryKey("all"))
        ?.prs.find((pr) => prKey(pr) === key),
    ).toEqual(newer);
  });

  test("an older settle token cannot clear a newer action", () => {
    const client = clientWith();
    const key = prKey(newer);
    const first = applyPRPatch(key, { isDraft: true });
    const second = applyPRPatch(key, { title: "Second" });
    settlePROverlay(client, key, first);
    expect(usePROverlayStore.getState().overlays[key]?.token).toBe(second);
    expect(
      client
        .getQueryData<PRListResponse>(prListQueryKey("all"))
        ?.prs.find((pr) => prKey(pr) === key)?.title,
    ).toBe("Newer");

    clearPROverlay(key, first);
    expect(usePROverlayStore.getState().overlays[key]?.token).toBe(second);
  });
});
