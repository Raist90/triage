import { describe, expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { EMPTY_PR_FILTERS } from "../../stores/ui";
import { makePR } from "../../test/fixtures";
import { prKey } from "./deck";
import type { ListEntry } from "./linked/prLinks";
import { usePRListFolds } from "./usePRListFolds";

function entry(repo: string, numbers: number[]): ListEntry {
  const members = numbers.map((number) => makePR({ repo, number }));
  return {
    baseRepo: repo,
    members,
    updatedAt: members[members.length - 1].updatedAt,
  };
}

function props(
  overrides: Partial<Parameters<typeof usePRListFolds>[0]> = {},
): Parameters<typeof usePRListFolds>[0] {
  return {
    entries: [],
    grouped: true,
    live: true,
    filtered: false,
    filters: EMPTY_PR_FILTERS,
    selectedPR: null,
    choices: {},
    ...overrides,
  };
}

describe("usePRListFolds", () => {
  test("toggles repository collapse", () => {
    const entries = [entry("acme/api", [1]), entry("acme/web", [2])];
    const { result } = renderHook((current) => usePRListFolds(current), {
      initialProps: props({ entries }),
    });

    expect([...result.current.collapsed]).toEqual([]);
    act(() => result.current.toggleCollapsed("acme/api"));
    expect([...result.current.collapsed]).toEqual(["acme/api"]);
    expect(result.current.byKey.has("acme/api#1")).toBe(false);
    expect(result.current.byKey.has("acme/web#2")).toBe(true);

    act(() => result.current.toggleCollapsed("acme/api"));
    expect([...result.current.collapsed]).toEqual([]);
    expect(result.current.byKey.has("acme/api#1")).toBe(true);
  });

  test("keeps a collapsed repository hidden by a filter until it is toggled again", () => {
    const api = entry("acme/api", [1]);
    const web = entry("acme/web", [2]);
    const { result, rerender } = renderHook(
      (current) => usePRListFolds(current),
      {
        initialProps: props({ entries: [api, web] }),
      },
    );

    act(() => result.current.toggleCollapsed("acme/api"));

    rerender(
      props({
        entries: [web],
        filtered: true,
        filters: { ...EMPTY_PR_FILTERS, query: "web" },
      }),
    );
    expect(result.current.collapsed.has("acme/api")).toBe(true);
    expect(result.current.byKey.has("acme/web#2")).toBe(true);

    rerender(props({ entries: [api, web], filters: { ...EMPTY_PR_FILTERS } }));
    expect(result.current.collapsed.has("acme/api")).toBe(true);
    expect(result.current.byKey.has("acme/api#1")).toBe(false);
    expect(result.current.byKey.has("acme/web#2")).toBe(true);
  });

  test("expands a collapsed repository that reappeared while filters stayed the same", () => {
    const api = entry("acme/api", [1]);
    const web = entry("acme/web", [2]);
    const webFilters = { ...EMPTY_PR_FILTERS, query: "web" };
    const { result, rerender } = renderHook(
      (current) => usePRListFolds(current),
      { initialProps: props({ entries: [api, web] }) },
    );

    act(() => result.current.toggleCollapsed("acme/api"));

    rerender(props({ entries: [web], filtered: true, filters: webFilters }));
    expect(result.current.collapsed.has("acme/api")).toBe(true);

    rerender(
      props({ entries: [api, web], filtered: true, filters: webFilters }),
    );
    expect(result.current.collapsed.has("acme/api")).toBe(true);

    rerender(props({ entries: [api, web], filters: { ...EMPTY_PR_FILTERS } }));
    expect(result.current.collapsed.has("acme/api")).toBe(false);
    expect(result.current.byKey.has("acme/api#1")).toBe(true);
  });

  test("expands a collapsed repository that stays visible when filters change", () => {
    const api = entry("acme/api", [1]);
    const { result, rerender } = renderHook(
      (current) => usePRListFolds(current),
      { initialProps: props({ entries: [api] }) },
    );

    act(() => result.current.toggleCollapsed("acme/api"));
    expect(result.current.collapsed.has("acme/api")).toBe(true);

    rerender(props({ entries: [api], filters: { ...EMPTY_PR_FILTERS } }));
    expect(result.current.collapsed.has("acme/api")).toBe(false);
    expect(result.current.byKey.has("acme/api#1")).toBe(true);
  });

  test("resets manual stack folds when the selection changes", () => {
    const stack = entry("acme/api", [1, 2]);
    const base = prKey(stack.members[stack.members.length - 1]);
    const { result, rerender } = renderHook(
      (current) => usePRListFolds(current),
      { initialProps: props({ entries: [stack], filtered: true }) },
    );

    act(() => result.current.setFold(base, false));
    expect(result.current.open.size).toBe(0);
    expect([...result.current.byKey.keys()]).toEqual([base]);

    rerender(
      props({ entries: [stack], filtered: true, selectedPR: "acme/web#9" }),
    );
    expect(result.current.open.size).toBe(1);
    expect([...result.current.byKey.keys()]).toEqual([
      "acme/api#1",
      "acme/api#2",
    ]);
  });

  test("remembers a small stack after a refresh takes it past four members", async () => {
    const { result, rerender } = renderHook(
      (current) => usePRListFolds(current),
      { initialProps: props({ entries: [entry("acme/api", [4, 3, 2, 1])] }) },
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    rerender(props({ entries: [entry("acme/api", [5, 4, 3, 2, 1])] }));
    expect(result.current.open.size).toBe(1);
    expect(result.current.byKey.size).toBe(5);
  });
});
