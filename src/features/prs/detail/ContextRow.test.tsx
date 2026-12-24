import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import type { ContextEntry } from "../../../lib/types";
import * as actualOpen from "../../../lib/open";
import { renderWithQuery } from "../../../test/render";

const openExternal = mock(async (href: string): Promise<void> => {
  void href;
});

mock.module("../../../lib/open", () => ({
  ...actualOpen,
  openExternal,
}));

const { ContextRow } = await import("./ContextRow");

beforeEach(() => {
  openExternal.mockClear();
});

afterAll(() => {
  mock.module("../../../lib/open", () => actualOpen);
});

const entries: ContextEntry[] = [
  {
    id: "C1",
    source: "linear",
    title: "Cache isolation between tenants",
    url: "https://linear.app/acme/issue/ENG-123",
    body: "Writes must include the tenant id.",
    createdAt: "2026-06-15T10:00:00Z",
  },
  {
    id: "C2",
    source: "note",
    title: "Keep the existing invalidation path",
    body: "The deploy script still calls the old helper.",
    createdAt: "2026-06-15T11:00:00Z",
  },
];

describe("ContextRow", () => {
  test("hides when both entries and description are empty", () => {
    const { container } = renderWithQuery(
      <ContextRow
        description="  "
        entries={[]}
        open={false}
        onToggle={() => {}}
      />,
    );
    expect(container.textContent).toBe("");
  });

  test("falls back to the PR body when there are no entries", () => {
    renderWithQuery(
      <ContextRow
        description={"Adds tenant keys.\n\nMore detail."}
        entries={[]}
        open={false}
        onToggle={() => {}}
      />,
    );
    expect(screen.getByText("PR body")).toBeDefined();
    expect(screen.getAllByText("Adds tenant keys.").length).toBeGreaterThan(0);
  });

  test("shows entries even when the PR body is empty, with source chips and count", () => {
    let open = false;
    const onToggle = () => {
      open = !open;
    };
    const { rerender } = renderWithQuery(
      <ContextRow
        description=""
        entries={entries}
        open={open}
        onToggle={onToggle}
      />,
    );
    expect(
      screen.getAllByText("Cache isolation between tenants").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("linear").length).toBeGreaterThan(0);
    expect(screen.getAllByText("note").length).toBeGreaterThan(0);
    expect(screen.getByText("2 entries")).toBeDefined();
    const collapsed = screen.getByRole("button", { name: /Context/ });
    expect(collapsed.textContent).not.toContain("linear");
    expect(collapsed.textContent).not.toContain("note");

    fireEvent.click(collapsed);
    rerender(
      <ContextRow
        description=""
        entries={entries}
        open={true}
        onToggle={onToggle}
      />,
    );
    expect(
      screen.getByText("Keep the existing invalidation path"),
    ).toBeDefined();
    expect(
      screen.getByText("The deploy script still calls the old helper."),
    ).toBeDefined();
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(
      "https://linear.app/acme/issue/ENG-123",
    );
    fireEvent.click(link);
    expect(openExternal).toHaveBeenCalledWith(
      "https://linear.app/acme/issue/ENG-123",
    );
  });
});
