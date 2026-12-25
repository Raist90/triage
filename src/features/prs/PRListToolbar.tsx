import {
  ArrowLeft,
  ChevronDown,
  ListFilter,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { IconButton } from "../../components/ui";
import { RepoFilter } from "../../components/RepoFilter";
import { cx } from "../../lib/cx";
import type { PR, PRListResponse, Repo } from "../../lib/types";
import type { MineScope, PRFilterSection, PRFilters } from "../../stores/ui";
import { PRFilterPopover } from "./PRFilterPopover";
import { hasFacetFilters } from "./prFilters";

// The list remounts on a scope change; the new toolbar picks this up once so
// keyboard focus lands back on the repo trigger.
let refocusRepoTrigger = false;

/** The 46px list band: identity, repo scope, search, facets and refresh. */
export function PRListToolbar({
  tabLabel,
  mineMode,
  onBack,
  incompleteRepos = [],
  isLoading,
  isFiltered,
  shown,
  total,
  repo,
  repos,
  prs,
  filters,
  searchOpen,
  filtersOpen,
  refreshing,
  onSelectRepo,
  onOpenSearch,
  onCloseSearch,
  onFocusList,
  onSetQuery,
  onToggleFilters,
  onCloseFilters,
  onRefresh,
  onToggleFacet,
  onSetFacet,
  onToggleDrafts,
  onClearFilters,
}: {
  tabLabel: string;
  mineMode?: MineScope["kind"];
  onBack: () => void;
  incompleteRepos?: PRListResponse["incompleteRepos"];
  isLoading: boolean;
  isFiltered: boolean;
  shown: number;
  total: number;
  repo: string | null;
  repos: Repo[];
  prs: PR[];
  filters: PRFilters;
  searchOpen: boolean;
  filtersOpen: boolean;
  refreshing: boolean;
  onSelectRepo: (repo: string | null) => void;
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  onFocusList: () => void;
  onSetQuery: (query: string) => void;
  onToggleFilters: () => void;
  onCloseFilters: () => void;
  onRefresh: () => void;
  onToggleFacet: (section: PRFilterSection, value: string) => void;
  onSetFacet: (section: PRFilterSection, values: string[]) => void;
  onToggleDrafts: () => void;
  onClearFilters: () => void;
}) {
  const searchRef = useRef<HTMLInputElement | null>(null);
  const filterRef = useRef<HTMLDivElement | null>(null);
  const repoWrapRef = useRef<HTMLDivElement | null>(null);
  const repoTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [repoOpen, setRepoOpen] = useState(false);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (!refocusRepoTrigger) return;
    refocusRepoTrigger = false;
    const frame = window.requestAnimationFrame(() => {
      repoTriggerRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // A click anywhere outside the filter button and its panel dismisses it.
  useEffect(() => {
    if (!filtersOpen) return;
    function handlePointerDown(event: MouseEvent) {
      if (
        filterRef.current &&
        event.target instanceof Node &&
        !filterRef.current.contains(event.target)
      ) {
        onCloseFilters();
      }
    }
    window.addEventListener("mousedown", handlePointerDown);
    return () => window.removeEventListener("mousedown", handlePointerDown);
  }, [filtersOpen, onCloseFilters]);

  useEffect(() => {
    if (!repoOpen) return;
    function handlePointerDown(event: PointerEvent) {
      if (
        repoWrapRef.current &&
        event.target instanceof Node &&
        !repoWrapRef.current.contains(event.target)
      ) {
        setRepoOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // The focused RepoFilter owns Escape while its list or search has focus.
      if (
        repoWrapRef.current &&
        event.target instanceof Node &&
        repoWrapRef.current.contains(event.target)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setRepoOpen(false);
      repoTriggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [repoOpen]);

  function selectRepo(next: string | null) {
    setRepoOpen(false);
    if (next === repo) {
      repoTriggerRef.current?.focus();
      return;
    }
    refocusRepoTrigger = true;
    onSelectRepo(next);
    window.setTimeout(() => {
      refocusRepoTrigger = false;
    }, 100);
  }

  const repoLabel = repo ? (repo.split("/")[1] ?? repo) : "All repos";
  const countLabel = isLoading
    ? "Loading…"
    : isFiltered
      ? `${shown} of ${total}`
      : incompleteRepos.length > 0
        ? `${shown} loaded`
        : `${total}`;

  const toolbar = (
    <div
      data-tauri-drag-region
      className="relative flex h-11.5 shrink-0 items-center justify-between gap-2 pr-1 pl-3"
    >
      {searchOpen ? (
        <label className="relative block min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-fg-faint"
            aria-hidden
          />
          <input
            ref={searchRef}
            type="text"
            value={filters.query}
            onChange={(event) => onSetQuery(event.target.value)}
            onBlur={() => {
              if (filters.query.trim() === "") onCloseSearch();
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              if (filters.query) {
                onSetQuery("");
              } else {
                onCloseSearch();
                onFocusList();
              }
            }}
            placeholder="Search pull requests"
            aria-label="Search pull requests"
            className="h-7 w-full rounded-sm border border-line bg-surface px-7 text-meta text-fg placeholder:text-fg-faint focus:border-line-strong focus:outline-none"
          />
          {filters.query ? (
            <button
              type="button"
              onClick={() => {
                onSetQuery("");
                searchRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute top-1/2 right-1 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-fg-faint transition-colors hover:text-fg"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </label>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-1.25">
          {mineMode && mineMode !== "repos" && (
            <IconButton
              label="Back to repositories"
              className="-ml-1.5 w-6.5 shrink-0 rounded-md! text-fg-muted! hover:bg-raised! hover:text-fg!"
              onClick={onBack}
            >
              <ArrowLeft className="size-4" aria-hidden />
            </IconButton>
          )}
          <span className="truncate text-ui font-medium text-fg">
            {tabLabel}
          </span>
          <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
            {countLabel}
          </span>
          {!mineMode && (
            <div ref={repoWrapRef} className="relative min-w-0">
              <button
                ref={repoTriggerRef}
                type="button"
                aria-expanded={repoOpen}
                aria-haspopup="dialog"
                title="Filter by repository"
                onClick={() => setRepoOpen((open) => !open)}
                className={cx(
                  "inline-flex h-7 max-w-full items-center gap-1 rounded-sm px-2 font-mono text-meta transition-colors",
                  repoOpen
                    ? "bg-line text-fg-body"
                    : "text-fg-body hover:bg-surface hover:text-fg",
                )}
              >
                <span className="truncate">{repoLabel}</span>
                <ChevronDown className="size-3 shrink-0" aria-hidden />
              </button>
              {repoOpen ? (
                <div
                  role="dialog"
                  aria-label="Choose repository"
                  className="absolute top-full left-0 z-30 mt-1 w-65 max-w-[calc(100vw-160px)] surface-in elevated p-2"
                >
                  <RepoFilter
                    repos={repos}
                    selectedRepo={repo}
                    onSelect={selectRepo}
                    onClose={() => {
                      setRepoOpen(false);
                      repoTriggerRef.current?.focus();
                    }}
                  />
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}
      {mineMode !== "repos" && (
        <div
          className={cx(
            "flex shrink-0 items-center",
            searchOpen && "absolute right-1",
          )}
        >
          {!searchOpen && (
            <IconButton label="Search pull requests (/)" onClick={onOpenSearch}>
              <Search className="size-4" aria-hidden />
            </IconButton>
          )}
          <div ref={filterRef} className="relative h-7">
            {!searchOpen && (
              <IconButton
                label="Filter pull requests (f)"
                aria-pressed={filtersOpen || hasFacetFilters(filters)}
                className="aria-pressed:bg-line aria-pressed:text-fg"
                onClick={onToggleFilters}
              >
                <ListFilter className="size-4" aria-hidden />
              </IconButton>
            )}
            {filtersOpen ? (
              <PRFilterPopover
                anchorRef={filterRef}
                prs={prs}
                filters={filters}
                showRepos={!mineMode && repo === null}
                shown={shown}
                total={total}
                onToggleFacet={onToggleFacet}
                onSetFacet={onSetFacet}
                onToggleDrafts={onToggleDrafts}
                onClear={onClearFilters}
                onClose={onCloseFilters}
              />
            ) : null}
          </div>

          {!searchOpen && (
            <IconButton
              label="Refresh from GitHub"
              onClick={onRefresh}
              disabled={refreshing}
            >
              <RefreshCw
                className={`size-4 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden
              />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );

  return (
    <>
      {toolbar}
      {incompleteRepos.length > 0 ? (
        <details className="shrink-0 px-3 py-2 text-meta text-fg-muted">
          <summary className="cursor-pointer">
            Partial results · {incompleteRepos.length} incomplete
          </summary>
          <ul className="mt-2 space-y-1">
            {incompleteRepos.map(({ repo, status }) => (
              <li key={repo}>
                <span className="font-mono">{repo}</span> ·{" "}
                {status === "failed"
                  ? "Fetch failed"
                  : "More results available"}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
