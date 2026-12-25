import { ChevronRight, FolderGit, GitBranch } from "lucide-react";
import { Fragment, useEffect, useRef } from "react";
import { MicroLabel } from "../../components/ui";
import { cx } from "../../lib/cx";
import type { PR, Repo } from "../../lib/types";
import { useUIStore } from "../../stores/ui";

export function MineRepoList({
  repos,
  prs,
  loading,
}: {
  repos: Repo[];
  prs: PR[];
  loading: boolean;
}) {
  const previous = useUIStore((state) => state.lastMineScope);
  const open = useUIStore((state) => state.openMineScope);
  const focusRef = useRef<HTMLButtonElement>(null);
  const counts = new Map<string, number>();
  for (const pr of prs) {
    const key = pr.repo.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const entries = [
    { label: "All my PRs", count: prs.length, scope: { kind: "all" } as const },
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
    entries.find(({ label }) => label === previousRepo)?.label ?? "All my PRs";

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
        const Icon = all ? GitBranch : FolderGit;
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
              className={cx(
                "flex h-10 w-full items-center gap-2.5 rounded-[7px] px-2.5 text-left text-ui font-medium",
                all
                  ? "bg-accent/10 text-accent"
                  : "text-fg-body hover:bg-raised hover:text-fg",
              )}
            >
              <Icon className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {loading ? (
                <span className="h-2 w-4 rounded-sm bg-line" aria-hidden />
              ) : (
                <span className="font-mono text-micro text-fg-muted tabular-nums">
                  {count}
                </span>
              )}
              <ChevronRight
                className="size-3 shrink-0 text-fg-faint"
                aria-hidden
              />
            </button>
          </Fragment>
        );
      })}
    </nav>
  );
}
