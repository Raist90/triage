import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { PRStateTag } from "./PRStateTag";
import { prStatus } from "./prStatus";

describe("prStatus", () => {
  test("terminal states win over draft", () => {
    expect(prStatus({ state: "merged", isDraft: false })).toBe("merged");
    expect(prStatus({ state: "closed", isDraft: false })).toBe("closed");
    expect(prStatus({ state: "closed", isDraft: true })).toBe("closed");
  });

  test("open drafts read as draft, open PRs as open", () => {
    expect(prStatus({ state: "open", isDraft: true })).toBe("draft");
    expect(prStatus({ state: "open", isDraft: false })).toBe("open");
  });

  test("unknown states fall through to open", () => {
    expect(prStatus({ state: "", isDraft: false })).toBe("open");
  });
});

describe("PRStateTag", () => {
  test("uses purple for merged and red for closed", () => {
    const { rerender } = render(<PRStateTag status="merged" />);
    expect(screen.getByText("Merged").className).toContain("text-merged");
    rerender(<PRStateTag status="closed" />);
    expect(screen.getByText("Closed").className).toContain("text-danger");
  });

  test("open renders no tag", () => {
    const { container } = render(<PRStateTag status="open" />);
    expect(container.textContent).toBe("");
  });
});
