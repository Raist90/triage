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

const { Overview } = await import("./Overview");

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

describe("Overview", () => {
  test("keeps the byline and body without repeating a matching GitHub title", () => {
    renderWithQuery(
      <Overview
        title="My PR"
        author="alex"
        createdAt={entries[0].createdAt}
        description=""
        entries={[
          { ...entries[0], source: "github", title: "My PR", url: undefined },
        ]}
      />,
    );
    expect(screen.getAllByText("My PR")).toHaveLength(1);
    expect(
      screen.getByText("alex").parentElement?.querySelector("time")?.dateTime,
    ).toBe(entries[0].createdAt);
    expect(screen.getByText(entries[0].body)).toBeDefined();
  });
  test("omits the article when both entries and description are empty", () => {
    const { container } = renderWithQuery(
      <Overview title="My PR" description="  " entries={[]} />,
    );
    expect(container.querySelector("article")).toBeNull();
    expect(screen.getByRole("heading", { name: "My PR" })).toBeDefined();
  });

  test("falls back to the PR body when there are no entries", () => {
    renderWithQuery(
      <Overview
        title="My PR"
        description={"Adds tenant keys.\n\nMore detail."}
        entries={[]}
      />,
    );
    expect(screen.getByRole("button", { name: "Description" })).toBeDefined();
    expect(screen.getAllByText("Adds tenant keys.").length).toBeGreaterThan(0);
  });

  test("shows entries even when the PR body is empty, with source chips and count", () => {
    renderWithQuery(
      <Overview title="My PR" description="" entries={entries} />,
    );
    expect(
      screen.getAllByText("Cache isolation between tenants").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("linear").length).toBeGreaterThan(0);
    expect(screen.getAllByText("note").length).toBeGreaterThan(0);
    expect(screen.getByText("2 entries")).toBeDefined();
    const collapsed = screen.getByRole("button", { name: /Description/ });
    expect(collapsed.textContent).not.toContain("linear");
    expect(collapsed.textContent).not.toContain("note");

    fireEvent.click(collapsed);
    expect(collapsed.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(collapsed);
    expect(
      screen.getByText("Keep the existing invalidation path"),
    ).toBeDefined();
    expect(
      screen.getByText("The deploy script still calls the old helper."),
    ).toBeDefined();
    const link = screen.getByRole("link", { name: "ENG-123" });
    expect(link.getAttribute("href")).toBe(
      "https://linear.app/acme/issue/ENG-123",
    );
    fireEvent.click(link);
    expect(openExternal).toHaveBeenCalledWith(
      "https://linear.app/acme/issue/ENG-123",
    );
  });
});
