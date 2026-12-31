import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { useDelayedLoading } from "./useDelayedLoading";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

function advance(ms: number) {
  act(() => jest.advanceTimersByTime(ms));
}

test("fast and cached answers never show placeholders", () => {
  const { result, rerender } = renderHook(
    (pending: boolean) => useDelayedLoading(pending),
    { initialProps: false },
  );
  expect(result.current.busy).toBe(false);
  rerender(true);
  advance(149);
  expect(result.current.visible).toBe(false);
  rerender(false);
  advance(500);
  expect(result.current.busy).toBe(false);
});

test("visible placeholders last at least 300ms without delaying slow answers", () => {
  const { result, rerender } = renderHook(
    (pending: boolean) => useDelayedLoading(pending),
    { initialProps: true },
  );
  advance(150);
  expect(result.current.visible).toBe(true);
  rerender(false);
  advance(299);
  expect(result.current.visible).toBe(true);
  advance(1);
  expect(result.current.busy).toBe(false);
  rerender(true);
  advance(150);
  advance(500);
  expect(result.current.visible).toBe(true);
  rerender(false);
  expect(result.current.busy).toBe(false);
});

test("navigation resets the delay and errors bypass the minimum", () => {
  const { result, rerender } = renderHook(
    ({ key, error }) => useDelayedLoading(!error, error, key),
    { initialProps: { key: "a", error: false } },
  );
  advance(150);
  rerender({ key: "b", error: false });
  expect(result.current.visible).toBe(false);
  advance(150);
  expect(result.current.visible).toBe(true);
  rerender({ key: "b", error: true });
  expect(result.current.busy).toBe(false);
});
