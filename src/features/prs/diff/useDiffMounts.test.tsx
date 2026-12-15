import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { RefObject } from "react";
import { useDiffMounts } from "./useDiffMounts";

type FakeEntry = { target: Element; isIntersecting: boolean };

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  callback: IntersectionObserverCallback;
  observed = new Set<Element>();

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(element: Element) {
    this.observed.add(element);
  }

  unobserve(element: Element) {
    this.observed.delete(element);
  }

  disconnect() {
    this.observed.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(entries: FakeEntry[]) {
    this.callback(
      entries as unknown as IntersectionObserverEntry[],
      this as unknown as IntersectionObserver,
    );
  }
}

const originalObserver = globalThis.IntersectionObserver;

afterEach(() => {
  globalThis.IntersectionObserver = originalObserver;
  FakeIntersectionObserver.instances = [];
});

function Harness({
  paneRef,
  sectionRefs,
}: {
  paneRef: RefObject<HTMLDivElement | null>;
  sectionRefs: RefObject<Map<string, HTMLElement>>;
}) {
  const { mounted, resetMounts, onSectionRef } = useDiffMounts(
    paneRef,
    sectionRefs,
  );
  return (
    <div>
      <div ref={paneRef} data-testid="pane" />
      {["a", "b", "c", "d"].map((key) => (
        <section
          key={key}
          data-diff-file={key}
          data-testid={`section-${key}`}
          ref={(element) => onSectionRef(key, element)}
        />
      ))}
      <output data-testid="mounted">{[...mounted].sort().join(",")}</output>
      <button type="button" onClick={resetMounts}>
        reset
      </button>
    </div>
  );
}

function mockRect(element: Element, top: number, bottom: number) {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ top, bottom }),
  });
}

describe("useDiffMounts", () => {
  test("resets from expanded layout and ignores stale intersections", () => {
    FakeIntersectionObserver.instances = [];
    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;

    const paneRef: RefObject<HTMLDivElement | null> = { current: null };
    const sectionRefs: RefObject<Map<string, HTMLElement>> = {
      current: new Map(),
    };
    render(<Harness paneRef={paneRef} sectionRefs={sectionRefs} />);

    const pane = screen.getByTestId("pane");
    mockRect(pane, 0, 600);
    const sections = ["a", "b", "c", "d"].map(
      (key) => screen.getByTestId(`section-${key}`) as HTMLElement,
    );
    // Collapsed headers all sit inside the 800px root margin.
    sections.forEach((section, index) =>
      mockRect(section, index * 44, index * 44 + 44),
    );

    const observer =
      FakeIntersectionObserver.instances[
        FakeIntersectionObserver.instances.length - 1
      ];
    expect(observer).toBeDefined();
    if (!observer) return;
    expect(observer.observed.size).toBe(4);

    act(() =>
      observer.trigger(
        sections.map((target) => ({ target, isIntersecting: true })),
      ),
    );
    expect(screen.getByTestId("mounted").textContent).toBe("a,b,c,d");

    // After expansion only the first file sits near the viewport.
    mockRect(sections[0]!, 0, 2000);
    mockRect(sections[1]!, 2000, 2100);
    mockRect(sections[2]!, 2100, 2200);
    mockRect(sections[3]!, 2200, 2300);

    fireEvent.click(screen.getByRole("button", { name: "reset" }));
    expect(screen.getByTestId("mounted").textContent).toBe("a");

    // A callback queued with the old collapsed geometry must not remount all.
    act(() =>
      observer.trigger(
        sections.map((target) => ({ target, isIntersecting: true })),
      ),
    );
    expect(screen.getByTestId("mounted").textContent).toBe("a");

    // Real intersections after expansion still mount newly near sections.
    mockRect(sections[2]!, 300, 400);
    act(() =>
      observer.trigger([{ target: sections[2]!, isIntersecting: true }]),
    );
    expect(screen.getByTestId("mounted").textContent).toBe("a,c");
  });
});
