import { Skeleton } from "../../components/Skeleton";
import { BookMarked, ChevronRight, Layers } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { listNavigationIndex } from "./listNavigation";
import { MicroLabel } from "../../components/ui";
import { cx } from "../../lib/cx";
import type { PR, Repo } from "../../lib/types";
import { useUIStore } from "../../stores/ui";

export function PRRepoList({
  allLabel,
  repos,
  prs,
  loading,
  showSkeleton,
  partial,
}: {
  allLabel: string;
  repos: Repo[];
  prs: PR[];
  loading: boolean;
  showSkeleton?: boolean;
  partial: boolean;
}) {
  const previous = useUIStore((state) => state.lastDeckScope);
  const open = useUIStore((state) => state.openPRScope);
  const focusRef = useRef<HTMLButtonElement>(null);
  const counts = new Map<string, number>();
  for (const pr of prs) {
    const key = pr.repo.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const entries = [
    { label: allLabel, count: prs.length, scope: { kind: "all" } as const },
    ...repos.map(({ owner, name }) => {
      const repo = `${owner}/${name}`;
      return {
        label: repo,
        count: counts.get(repo.toLowerCase()) ?? 0,
        scope: { kind: "repo", repo } as const,
      };
    }),
  ];
  const previousRepo = previous?.kind === "repo" ? previous.repo : null;
  const [cursor, setCursor] = useState(previousRepo ?? allLabel);
  const focusLabel = entries.some(({ label }) => label === cursor)
    ? cursor
    : allLabel;

  useEffect(() => {
    focusRef.current?.focus();
  }, [focusLabel]);

  return (
    <nav
      aria-label="Repositories"
      className="min-h-0 flex-1 overflow-y-auto p-2"
    >
      <div
        role="toolbar"
        aria-label="Repository scope"
        aria-orientation="vertical"
        className="flex flex-col gap-1"
      >
        {entries.map(({ label, count, scope }, index) => {
          const combined = scope.kind === "all";
          const Icon = combined ? Layers : BookMarked;
          const empty = !loading && count === 0;
          return (
            <Fragment key={label}>
              {index === 1 && (
                <h2 className="mt-3 px-2.5 pb-1">
                  <MicroLabel className="block font-semibold! text-fg-muted!">
                    Repositories
                  </MicroLabel>
                </h2>
              )}
              <button
                type="button"
                ref={label === focusLabel ? focusRef : undefined}
                tabIndex={label === focusLabel ? 0 : -1}
                onFocus={() => setCursor(label)}
                onKeyDown={(event) => {
                  const next = listNavigationIndex(
                    event.key,
                    index,
                    entries.length,
                  );
                  if (next === null) return;
                  event.preventDefault();
                  setCursor(entries[next].label);
                }}
                onClick={() => open(scope)}
                className={cx(
                  "group flex h-10 w-full shrink-0 items-center gap-2.5 rounded-sm px-2.5 text-left hover:bg-raised hover:text-fg motion-safe:transition-colors motion-safe:duration-100",
                  combined
                    ? "font-display text-prose font-semibold text-fg"
                    : "font-mono text-meta font-medium tabular-nums",
                  !combined && (empty ? "text-fg-muted" : "text-fg-body"),
                )}
                title={label}
              >
                <Icon
                  aria-hidden
                  className={cx(
                    "size-4 shrink-0",
                    combined
                      ? "text-accent"
                      : empty
                        ? "text-fg-faint"
                        : "text-fg-muted",
                  )}
                />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {loading ? (
                  <span aria-busy className="w-4">
                    {showSkeleton && (
                      <span className="skeleton block">
                        <Skeleton className="h-2.5 w-4" />
                      </span>
                    )}
                  </span>
                ) : (
                  <span
                    className={cx(
                      "shrink-0 font-mono text-meta font-medium tabular-nums group-hover:text-fg",
                      empty ? "text-fg-faint" : "text-fg",
                    )}
                  >
                    {combined && partial ? `${count} loaded` : count}
                  </span>
                )}
                <ChevronRight
                  className="size-3 shrink-0 text-fg-faint group-hover:text-fg group-focus-visible:text-fg motion-safe:transition-transform motion-safe:duration-100 motion-safe:group-hover:translate-x-0.5"
                  aria-hidden
                />
              </button>
            </Fragment>
          );
        })}
      </div>
    </nav>
  );
}
