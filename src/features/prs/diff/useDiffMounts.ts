import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/**
 * Whether the environment can observe viewport proximity. When it cannot, the
 * diff falls back to mounting every open body, which is what tests and any
 * odd webview expect.
 */
export const canLazyMount = typeof IntersectionObserver !== "undefined";

/**
 * Lazy body mounting for the diff pane. A body mounts shortly before it
 * reaches the viewport and stays mounted once mounted, so an open composer
 * survives scrolling. A mode change resets that memory to the sections
 * currently near the viewport. Scroll compensation keeps the visible rows in
 * place when an above-viewport placeholder grows after mounting.
 */
export function useDiffMounts(
  paneRef: RefObject<HTMLDivElement | null>,
  sectionRefs: RefObject<Map<string, HTMLElement>>,
) {
  const [mounted, setMounted] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const bodyObserver = useRef<IntersectionObserver | null>(null);
  // Sections currently inside the observer's margin.
  const nearSections = useRef<ReadonlySet<string>>(new Set<string>());

  const resetMounts = useCallback(() => {
    setMounted(new Set(nearSections.current));
  }, []);

  // Mount a body shortly before it reaches the viewport. Expanding every file
  // at once then costs a few mounts, not the whole PR.
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane || !canLazyMount) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const near = new Set(nearSections.current);
        const entered: string[] = [];
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.diffFile;
          if (key === undefined) continue;
          if (entry.isIntersecting) {
            near.add(key);
            entered.push(key);
          } else {
            near.delete(key);
          }
        }
        nearSections.current = near;
        if (entered.length === 0) return;
        setMounted((current) => {
          let next: Set<string> | null = null;
          for (const key of entered) {
            if (current.has(key)) continue;
            next ??= new Set(current);
            next.add(key);
          }
          return next ?? current;
        });
      },
      { root: pane, rootMargin: "800px 0px" },
    );
    bodyObserver.current = observer;
    for (const element of sectionRefs.current.values()) {
      observer.observe(element);
    }
    return () => {
      observer.disconnect();
      bodyObserver.current = null;
    };
  }, [paneRef, sectionRefs]);

  // Stable registration so a memoized section owns its own ref callback.
  // Must be referentially stable: a fresh closure here would invalidate every
  // memoized section and re-render the whole diff on each selection change.
  const onSectionRef = useCallback(
    (key: string, element: HTMLElement | null) => {
      const previous = sectionRefs.current.get(key);
      if (previous !== undefined && previous !== element) {
        bodyObserver.current?.unobserve(previous);
      }
      if (element) {
        sectionRefs.current.set(key, element);
        bodyObserver.current?.observe(element);
      } else {
        sectionRefs.current.delete(key);
      }
    },
    [sectionRefs],
  );

  // A placeholder is a floor, not the exact height: comment threads, finding
  // patches and open semantic rows add rows. When such a body mounts above the
  // viewport, shift the scroll by the difference so the visible rows stay put.
  const onBodySettled = useCallback(
    (key: string, delta: number) => {
      const pane = paneRef.current;
      const section = sectionRefs.current.get(key);
      if (!pane || !section) return;
      const paneTop = pane.getBoundingClientRect().top;
      if (section.getBoundingClientRect().top < paneTop) {
        pane.scrollTop += delta;
      }
    },
    [paneRef, sectionRefs],
  );

  return { mounted, resetMounts, onSectionRef, onBodySettled };
}
