import { ArrowLeft, ListFilter, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { IconButton } from "../../components/ui";
import { cx } from "../../lib/cx";
import type { PR, PRListResponse } from "../../lib/types";
import type { PRScope, PRFilterSection, PRFilters } from "../../stores/ui";
import { PRFilterPopover } from "./PRFilterPopover";
import { hasFacetFilters } from "./prFilters";

/** The 46px list band: identity, repo scope, search, facets and refresh. */
export function PRListToolbar({
  tabLabel,
  mode,
  onBack,
  incompleteRepos = [],
  isLoading,
  isFiltered,
  shown,
  total,
  prs,
  filters,
  searchOpen,
  filtersOpen,
  refreshing,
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
  mode: PRScope["kind"];
  onBack: () => void;
  incompleteRepos?: PRListResponse["incompleteRepos"];
  isLoading: boolean;
  isFiltered: boolean;
  shown: number;
  total: number;
  prs: PR[];
  filters: PRFilters;
  searchOpen: boolean;
  filtersOpen: boolean;
  refreshing: boolean;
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
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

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
          {mode !== "repos" && (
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
        </div>
      )}
      {mode !== "repos" && (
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
                showRepos={mode === "all"}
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
