import { ArrowLeft, ListFilter, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { cx } from "../../lib/cx";
import { IconButton } from "../../components/ui";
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
        <div
          className="flex min-w-0 flex-1 items-center gap-2"
          onBlur={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget) &&
              !filters.query.trim()
            )
              onCloseSearch();
          }}
        >
          <Search className="size-3.5 shrink-0 text-fg-faint" aria-hidden />
          <input
            ref={searchRef}
            type="text"
            value={filters.query}
            onChange={(event) => onSetQuery(event.target.value)}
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
            className="h-7 min-w-0 flex-1 rounded-sm border border-line bg-raised px-2 text-ui text-fg placeholder:text-fg-faint focus:border-accent/45 focus:outline-none"
          />
          <IconButton
            label="Close search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onSetQuery("");
              onCloseSearch();
              onFocusList();
            }}
          >
            <X className="size-4" aria-hidden />
          </IconButton>
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-1.25">
          {mode !== "repos" && (
            <IconButton
              label="Back to repositories"
              className="-ml-1.5 w-6.5 shrink-0 rounded-sm! text-fg-muted! hover:bg-raised! hover:text-fg!"
              onClick={onBack}
            >
              <ArrowLeft className="size-4" aria-hidden />
            </IconButton>
          )}
          <span
            title={tabLabel}
            className={cx(
              "truncate text-fg",
              mode === "repo"
                ? "font-mono text-meta font-medium"
                : "font-display font-semibold tracking-[-0.02em]",
              mode === "repos" && "text-lead",
              mode === "all" && "text-prose",
            )}
          >
            {tabLabel}
          </span>
          {mode !== "repos" && (
            <span className="shrink-0 font-mono text-micro text-fg-muted tabular-nums">
              {countLabel}
            </span>
          )}
        </div>
      )}
      {mode !== "repos" && !searchOpen && (
        <div className="flex shrink-0 items-center">
          <IconButton label="Search pull requests" onClick={onOpenSearch}>
            <Search className="size-4" aria-hidden />
          </IconButton>
          <div ref={filterRef} className="relative h-7">
            <IconButton
              label="Filter pull requests"
              aria-pressed={filtersOpen || hasFacetFilters(filters)}
              className="aria-pressed:bg-line aria-pressed:text-fg"
              onClick={onToggleFilters}
            >
              <ListFilter className="size-4" aria-hidden />
            </IconButton>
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
