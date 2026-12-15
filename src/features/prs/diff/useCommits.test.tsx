import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import * as actualApi from "../../../lib/api";
import { HeadMovedError, loadCommitsForHead } from "../../../lib/prRefresh";
import type { PRCommit, PRCommitDiffResponse } from "../../../lib/types";

const commitA = (
  sha: string,
  title = `commit ${sha.slice(0, 7)}`,
): PRCommit => ({
  sha,
  title,
  author: "octocat",
  committedAt: "2026-06-15T11:50:00Z",
});

const diffFor = (sha: string): PRCommitDiffResponse => ({
  sha,
  files: [],
  additions: 0,
  deletions: 0,
});

const getPRCommits = mock(async () => ({
  headSHA: "a".repeat(40),
  commits: [commitA("a".repeat(40)), commitA("b".repeat(40))],
}));
const getPRCommitDiff = mock(async ({ sha }: { sha: string }) => diffFor(sha));

mock.module("../../../lib/api", () => ({
  ...actualApi,
  getPRCommits,
  getPRCommitDiff,
}));

const { useCommits } = await import("./useCommits");

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
}

function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  getPRCommits.mockClear();
  getPRCommitDiff.mockClear();
  const head = "a".repeat(40);
  getPRCommits.mockImplementation(async () => ({
    headSHA: head,
    commits: [commitA(head), commitA("b".repeat(40))],
  }));
  getPRCommitDiff.mockImplementation(async ({ sha }: { sha: string }) =>
    diffFor(sha),
  );
});

afterAll(() => {
  mock.module("../../../lib/api", () => actualApi);
});

describe("useCommits", () => {
  test("makes no request while disabled", async () => {
    const client = makeClient();
    const { result } = renderHook(
      () => useCommits("acme/web", 42, "a".repeat(40), false),
      { wrapper: wrapperFor(client) },
    );
    await act(async () => {});
    expect(getPRCommits).not.toHaveBeenCalled();
    expect(getPRCommitDiff).not.toHaveBeenCalled();
    expect(result.current.activeSHA).toBeNull();
  });

  test("loads the list when enabled and selects the first commit", async () => {
    const client = makeClient();
    const head = "a".repeat(40);
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useCommits("acme/web", 42, head, enabled),
      { wrapper: wrapperFor(client), initialProps: { enabled: false } },
    );
    await act(async () => {});
    expect(getPRCommits).not.toHaveBeenCalled();

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.activeSHA).toBe(head));
    await waitFor(() => expect(result.current.diff?.sha).toBe(head));
    expect(getPRCommits).toHaveBeenCalledTimes(1);
    expect(getPRCommits).toHaveBeenCalledWith({
      repo: "acme/web",
      number: 42,
      refresh: false,
    });
    expect(getPRCommitDiff).toHaveBeenCalledTimes(1);
    expect(getPRCommitDiff).toHaveBeenCalledWith({
      repo: "acme/web",
      number: 42,
      sha: head,
    });
    expect(result.current.commits).toHaveLength(2);
  });

  test("selecting another commit loads only its diff", async () => {
    const client = makeClient();
    const head = "a".repeat(40);
    const second = "b".repeat(40);
    const { result } = renderHook(
      () => useCommits("acme/web", 42, head, true),
      { wrapper: wrapperFor(client) },
    );
    await waitFor(() => expect(result.current.diff?.sha).toBe(head));

    act(() => result.current.selectCommit(second));

    await waitFor(() => expect(result.current.diff?.sha).toBe(second));
    expect(getPRCommitDiff.mock.calls.map(([input]) => input.sha)).toEqual([
      head,
      second,
    ]);
    expect(result.current.activeSHA).toBe(second);
  });

  test("a new head resets an active SHA that vanished and keeps one that survived", async () => {
    const client = makeClient();
    const headA = "a".repeat(40);
    const second = "b".repeat(40);
    const headB = "c".repeat(40);
    getPRCommits.mockImplementation(async () => ({
      headSHA: headA,
      commits: [commitA(headA), commitA(second)],
    }));
    const { result, rerender } = renderHook(
      ({ headSHA }: { headSHA: string }) =>
        useCommits("acme/web", 42, headSHA, true),
      { wrapper: wrapperFor(client), initialProps: { headSHA: headA } },
    );
    await waitFor(() => expect(result.current.diff?.sha).toBe(headA));
    act(() => result.current.selectCommit(second));
    await waitFor(() => expect(result.current.diff?.sha).toBe(second));

    // The new head still contains the active commit: it stays active.
    getPRCommits.mockImplementation(async () => ({
      headSHA: headB,
      commits: [commitA(headB), commitA(second)],
    }));
    rerender({ headSHA: headB });
    await waitFor(() => expect(result.current.commits[0]?.sha).toBe(headB));
    expect(result.current.activeSHA).toBe(second);

    // Another head dropped it: fall back to the first commit.
    const headC = "d".repeat(40);
    getPRCommits.mockImplementation(async () => ({
      headSHA: headC,
      commits: [commitA(headC)],
    }));
    rerender({ headSHA: headC });
    await waitFor(() => expect(result.current.activeSHA).toBe(headC));
    await waitFor(() => expect(result.current.diff?.sha).toBe(headC));
  });

  test("a mismatched headSHA files under the returned head and invalidates detail", async () => {
    const client = makeClient();
    const expected = "a".repeat(40);
    const moved = "b".repeat(40);
    client.setQueryData(["pr", "acme/web", 42], { pr: { headSHA: expected } });
    getPRCommits.mockImplementation(async () => ({
      headSHA: moved,
      commits: [commitA(moved)],
    }));

    await expect(
      loadCommitsForHead(client, "acme/web", 42, expected),
    ).rejects.toBeInstanceOf(HeadMovedError);

    expect(
      client.getQueryData(["pr-commits", "acme/web", 42, moved]),
    ).toBeDefined();
    expect(
      client.getQueryData(["pr-commits", "acme/web", 42, expected]),
    ).toBeUndefined();
    expect(client.getQueryState(["pr", "acme/web", 42])?.isInvalidated).toBe(
      true,
    );
  });
});
