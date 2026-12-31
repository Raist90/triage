import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { act, render, screen } from "@testing-library/react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { PRDiffResponse } from "../../../lib/types";
import { makeDiffResponse, makePR } from "../../../test/fixtures";
import { DiffDocument } from "./DiffDocument";

const pr = makePR();

function query<T>(
  state: Partial<UseQueryResult<T, Error>>,
): UseQueryResult<T, Error> {
  return {
    data: undefined,
    error: null,
    isError: false,
    isFetching: false,
    isPending: false,
    refetch: async () => ({}) as never,
    ...state,
  } as unknown as UseQueryResult<T, Error>;
}

function renderDocument(
  overrides: {
    active?: boolean;
    diffQuery?: UseQueryResult<PRDiffResponse, Error>;
  } = {},
) {
  return (
    <DiffDocument
      active={overrides.active ?? true}
      toolbar={null}
      pr={pr}
      prKey="acme/web#42"
      diffQuery={
        overrides.diffQuery ?? query<PRDiffResponse>({ isPending: true })
      }
      comments={{
        comments: [],
        pending: false,
        deletingID: null,
        submit: async () => null,
        remove: async () => null,
      }}
    />
  );
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

test("delays the diff skeleton and keeps it visible for at least 300ms", () => {
  const pending = query<PRDiffResponse>({ isPending: true });
  const loaded = query<PRDiffResponse>({ data: makeDiffResponse([]) });
  const { rerender } = render(renderDocument({ diffQuery: pending }));

  expect(document.querySelector(".skeleton")).toBeNull();
  act(() => jest.advanceTimersByTime(149));
  expect(document.querySelector(".skeleton")).toBeNull();
  act(() => jest.advanceTimersByTime(1));
  expect(document.querySelector(".skeleton")).not.toBeNull();

  rerender(renderDocument({ diffQuery: loaded }));
  act(() => jest.advanceTimersByTime(299));
  expect(document.querySelector(".skeleton")).not.toBeNull();
  act(() => jest.advanceTimersByTime(1));
  expect(document.querySelector(".skeleton")).toBeNull();
  expect(screen.getByText("No file changes")).toBeDefined();
});

test("does not show the skeleton while the diff tab is inactive", () => {
  const pending = query<PRDiffResponse>({ isPending: true });
  const { rerender } = render(
    renderDocument({ active: false, diffQuery: pending }),
  );

  act(() => jest.advanceTimersByTime(500));
  expect(document.querySelector(".skeleton")).toBeNull();

  rerender(renderDocument({ active: true, diffQuery: pending }));
  expect(document.querySelector(".skeleton")).toBeNull();
  act(() => jest.advanceTimersByTime(149));
  expect(document.querySelector(".skeleton")).toBeNull();
  act(() => jest.advanceTimersByTime(1));
  expect(document.querySelector(".skeleton")).not.toBeNull();
});

test("shows a diff error immediately without a skeleton", () => {
  const failed = query<PRDiffResponse>({
    isError: true,
    error: new Error("boom"),
  });
  render(renderDocument({ diffQuery: failed }));

  expect(screen.getByText("Can’t load the diff")).toBeDefined();
  expect(screen.getByText("boom")).toBeDefined();
  expect(document.querySelector(".skeleton")).toBeNull();
  act(() => jest.advanceTimersByTime(500));
  expect(document.querySelector(".skeleton")).toBeNull();
});
