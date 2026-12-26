import { expect, test, mock } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { makeFindings } from "../../../test/fixtures";
import { FindingIndex } from "./FindingIndex";

test("short reviews jump directly from cards and longer reviews group by file", () => {
  const focus = mock(() => {});
  const findings = makeFindings(4);
  const view = (n: number) => (
    <FindingIndex
      key={n}
      findings={findings.slice(0, n)}
      onFocusFinding={focus}
    />
  );
  const { container, rerender } = render(view(0));
  expect(container.textContent).toBe("");
  for (const n of [1, 3]) {
    rerender(view(n));
    expect(screen.queryByText("Collapse files")).toBeNull();
    const rows = screen.getAllByRole("button", { name: /Range validation/ });
    expect(rows).toHaveLength(n);
    fireEvent.click(rows[0]);
    expect(focus).toHaveBeenCalledWith(findings[0]);
    expect(rows[0].getAttribute("aria-current")).toBe("true");
  }
  rerender(view(4));
  const first = screen.getByTitle("src/report.ts");
  expect(first.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(first);
  rerender(view(4));
  expect(first.getAttribute("aria-expanded")).toBe("false");
});

test("groups twelve original notes exclusively with unique suffixes and focus return", () => {
  const findings = makeFindings();
  const focus = mock((finding: (typeof findings)[number]) => finding);
  render(<FindingIndex findings={findings} onFocusFinding={focus} />);
  const files = [
    "src/report.ts",
    "lib/shared/query.ts",
    "tests/shared/query.ts",
  ].map((path) => screen.getByTitle(path));
  expect(new Set(files.map((e) => e.getAttribute("aria-controls"))).size).toBe(
    3,
  );
  expect(files[0].textContent).toContain("2 warnings");
  expect(files[1].textContent).toContain("1 warning");
  expect(files[2].textContent).not.toContain("warning");
  expect(
    screen.getByText("lib/shared/query.ts", { selector: "[aria-hidden]" }),
  ).toBeDefined();
  for (const file of files) {
    if (file.getAttribute("aria-expanded") !== "true") fireEvent.click(file);
    const rows = screen.getAllByRole("button", { name: /Range validation/ });
    expect(rows).toHaveLength(4);
    for (const row of rows) fireEvent.click(row);
  }
  expect(focus.mock.calls).toEqual(findings.map((f) => [f]));
  fireEvent.click(screen.getByText("Collapse files"));
  expect(document.activeElement).toBe(files[0]);
  expect(screen.queryByText("Collapse files")).toBeNull();
});

test("prioritizes security then severity, clears removed IDs and never mutates the review", () => {
  const findings = makeFindings().map((f) => ({
    ...f,
    file: "very/long/" + "x".repeat(120) + ".ts",
  }));
  findings[11].category = "security";
  findings[5].severity = "blocking";
  const view = () => (
    <FindingIndex findings={[...findings]} onFocusFinding={() => {}} />
  );
  const { rerender } = render(view());
  const rows = screen.getAllByRole("button", { name: /Range validation/ });
  expect(rows).toHaveLength(12);
  expect(rows[0].textContent).toContain("Security");
  expect(rows[1].title).toContain("blocking");
  fireEvent.click(rows[1]);
  expect(rows[1].getAttribute("aria-current")).toBe("true");
  const removed = findings.splice(5, 1)[0];
  rerender(view());
  findings.push(removed);
  rerender(view());
  expect(
    screen
      .getByRole("button", { name: /^blocking/ })
      .hasAttribute("aria-current"),
  ).toBe(false);
  expect(findings[0].id).toBe("finding-0");
});
