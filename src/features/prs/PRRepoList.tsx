import { ChevronRight, FolderGit } from "lucide-react";
import { Fragment, useEffect, useRef } from "react";
import { MicroLabel } from "../../components/ui";
import type { PR, Repo } from "../../lib/types";
import { useUIStore } from "../../stores/ui";

export function PRRepoList({
  allLabel,
  repos,
  prs,
  loading,
}: {
  allLabel: string;
  repos: Repo[];
  prs: PR[];
  loading: boolean;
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
  const focusLabel =
    entries.find(({ label }) => label === previousRepo)?.label ?? allLabel;

  useEffect(() => {
    focusRef.current?.focus();
  }, [focusLabel]);

  return (
    <nav
      aria-label="Repositories"
      className="min-h-0 flex-1 overflow-y-auto p-2"
    >
      {entries.map(({ label, count, scope }, index) => {
        const all = scope.kind === "all";
        return (
          <Fragment key={label}>
            {index === 1 && (
              <h2 className="px-2 pt-4 pb-2">
                <MicroLabel className="block font-semibold! text-fg-muted!">
                  Repositories
                </MicroLabel>
              </h2>
            )}
            <button
              type="button"
              ref={label === focusLabel ? focusRef : undefined}
              onClick={() => open(scope)}
              className="group relative isolate flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-ui font-medium text-fg-body focus-visible:outline-none"
            >
              <span
                aria-hidden="true"
                className="row-fill inset-px rounded-md group-hover:bg-line group-focus:bg-line"
              />
              {all ? (
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.5}
                  className="relative z-1 size-3.5 shrink-0"
                  aria-hidden
                >
                  <circle cx="4" cy="3" r="2" />
                  <circle cx="4" cy="13" r="2" />
                  <circle cx="12" cy="13" r="2" />
                  <path d="M4 5v6m8 0V6q0-3-3-3H8" />
                </svg>
              ) : (
                <FolderGit
                  className="relative z-1 size-3.5 shrink-0"
                  aria-hidden
                />
              )}
              <span className="relative z-1 min-w-0 flex-1 truncate">
                {label}
              </span>
              {loading ? (
                <span
                  className="relative z-1 h-2 w-4 rounded-sm bg-line"
                  aria-hidden
                />
              ) : (
                <span className="relative z-1 font-mono text-micro text-fg-muted tabular-nums">
                  {count}
                </span>
              )}
              <ChevronRight
                className="relative z-1 size-3 shrink-0 text-fg-faint"
                aria-hidden
              />
            </button>
          </Fragment>
        );
      })}
    </nav>
  );
}
