import { describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { ChangeBar } from "./ChangeBar";

function segmentKinds(container: HTMLElement): string[] {
  const bar = container.querySelector('[aria-hidden="true"]');
  if (!bar) return [];
  return [...bar.children].map((segment) =>
    segment.className.includes("bg-accent") ? "accent" : "danger",
  );
}

describe("ChangeBar", () => {
  test("renders nothing without changes", () => {
    const { container } = render(<ChangeBar additions={0} deletions={0} />);
    expect(container.firstChild).toBeNull();
  });

  test("fills every segment with accent for additions only", () => {
    const { container } = render(<ChangeBar additions={12} deletions={0} />);
    expect(segmentKinds(container)).toEqual(Array(8).fill("accent"));
  });

  test("fills every segment with danger for deletions only", () => {
    const { container } = render(<ChangeBar additions={0} deletions={9} />);
    expect(segmentKinds(container)).toEqual(Array(8).fill("danger"));
  });

  test("splits mixed changes by the rounded share of additions", () => {
    const { container } = render(<ChangeBar additions={3} deletions={1} />);
    expect(segmentKinds(container)).toEqual([
      "accent",
      "accent",
      "accent",
      "accent",
      "accent",
      "accent",
      "danger",
      "danger",
    ]);
  });

  test("keeps one accent segment when additions are a tiny share", () => {
    const { container } = render(<ChangeBar additions={1} deletions={99} />);
    expect(segmentKinds(container)).toEqual([
      "accent",
      "danger",
      "danger",
      "danger",
      "danger",
      "danger",
      "danger",
      "danger",
    ]);
  });

  test("keeps one danger segment when deletions are a tiny share", () => {
    const { container } = render(<ChangeBar additions={99} deletions={1} />);
    expect(segmentKinds(container)).toEqual([
      "accent",
      "accent",
      "accent",
      "accent",
      "accent",
      "accent",
      "accent",
      "danger",
    ]);
  });
});
