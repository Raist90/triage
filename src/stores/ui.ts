import { parsePRKey } from "../lib/pr";
import { create } from "zustand";
import type {
  ArtifactStatus,
  CheckState,
  DiffFileKind,
  PRTabID,
  ReviewState,
} from "../lib/types";

/**
 * Ephemeral UI state only. Server data belongs to TanStack Query, never here.
 *
 * `selectedPR` is `owner/name#number`, or null when nothing is open.
 */
export type PRFilterSection =
  "review" | "triageReview" | "explain" | "checks" | "authors" | "repos";

/** Ordering for the diff file list. */
export type DiffSort = "priority" | "path";

/** The diff lists files or walks the deterministic review path. */
type DiffMode = "files" | "path";

/**
 * A row click that must open Overview. The token
 * re-applies on the same PR.
 */
type DetailIntent = {
  prKey: string;
  /** Re-triggers the same intent for two actions on one PR. */
  token: number;
};

/**
 * Client-side view over the loaded list. Filters never change the query key, so
 * toggling one costs no GitHub request and keeps the list mounted.
 */
export type PRFilters = {
  query: string;
  review: ReviewState[];
  triageReview: ArtifactStatus[];
  explain: ArtifactStatus[];
  checks: CheckState[];
  authors: string[];
  /** `owner/name`; only meaningful while the repo scope includes all repositories. */
  repos: string[];
  hideDrafts: boolean;
};

export const EMPTY_PR_FILTERS: PRFilters = {
  query: "",
  review: [],
  triageReview: [],
  explain: [],
  checks: [],
  authors: [],
  repos: [],
  hideDrafts: false,
};

type DeckScope = { kind: "all" } | { kind: "repo"; repo: string };
export type PRScope = { kind: "repos" } | DeckScope;

type UIState = {
  prScope: PRScope;
  lastDeckScope: DeckScope | null;
  openPRScope: (scope: PRScope) => void;
  activeTabID: PRTabID | null;
  selectedPR: string | null;
  linkedHistory: string[];
  openLinkedPR: (key: string) => void;
  /** Whether the detail panel is open over the list. */
  detailOpen: boolean;
  /** Whether the detail pane hides the rail and list. */
  detailFullscreen: boolean;
  barBeforeFullscreen: boolean;
  /** Diff file categories the user chose to exclude, session-wide. */
  hiddenFileKinds: DiffFileKind[];
  /** Priority keeps the highest-focus file first; path restores patch order. */
  diffSort: DiffSort;
  /** Files keeps the filterable file list; path walks the synthetic commits. */
  diffMode: DiffMode;
  /** Whether low-focus files are hidden from the diff file list. */
  hideLowPriority: boolean;
  /** Whether inline comment threads render in the diff. */
  showDiffComments: boolean;
  /** Whether whole-line code comments render in the diff. Display only. */
  stripCodeComments: boolean;
  /** Whether the review bar is open; starts open at the wide dock. */
  reviewBarOpen: boolean;
  /** PR list facets and search, session-wide. */
  prFilters: PRFilters;
  /** Row actions that must open Overview. */
  detailIntent: DetailIntent | null;
  setActiveTab: (tabID: PRTabID) => void;
  selectPR: (pr: string | null, preserveDetail?: boolean) => void;
  setDetailIntent: (intent: DetailIntent) => void;
  clearDetailIntent: () => void;
  closeDetail: () => void;
  toggleDetailFullscreen: () => void;
  toggleFileKind: (kind: DiffFileKind) => void;
  clearFileKinds: () => void;
  setDiffSort: (sort: DiffSort) => void;
  setDiffMode: (mode: DiffMode) => void;
  toggleLowPriority: () => void;
  toggleDiffComments: () => void;
  setShowDiffComments: (show: boolean) => void;
  toggleStripCodeComments: () => void;
  setReviewBarOpen: (open: boolean) => void;
  toggleReviewBar: () => void;
  setFilterQuery: (query: string) => void;
  toggleFilterFacet: (section: PRFilterSection, value: string) => void;
  setFilterFacet: (section: PRFilterSection, values: string[]) => void;
  toggleHideDrafts: () => void;
  clearPRFilters: () => void;
};

function toggle<T>(values: T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((current) => current !== value)
    : [...values, value];
}

export const reviewDock = "(min-width: 1100px)";
function initialReviewBarOpen(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia !== "function") return false;
  return window.matchMedia(reviewDock).matches;
}

export const useUIStore = create<UIState>((set) => ({
  prScope: { kind: "repos" },
  lastDeckScope: null,
  openPRScope: (scope) =>
    set((state) => {
      const previous = state.prScope;
      const clearSelection =
        scope.kind === "repo" &&
        state.selectedPR !== null &&
        parsePRKey(state.selectedPR)?.repo.toLowerCase() !==
          scope.repo.toLowerCase();
      return {
        prScope: scope,
        lastDeckScope:
          previous.kind === "repos" ? state.lastDeckScope : previous,
        prFilters: EMPTY_PR_FILTERS,
        detailIntent: null,
        ...(clearSelection && {
          selectedPR: null,
          linkedHistory: [],
          detailOpen: false,
          detailFullscreen: false,
        }),
      };
    }),
  activeTabID: null,
  selectedPR: null,
  linkedHistory: [],
  detailOpen: false,
  detailFullscreen: false,
  barBeforeFullscreen: false,
  hiddenFileKinds: [],
  diffSort: "priority",
  diffMode: "files",
  hideLowPriority: false,
  showDiffComments: true,
  stripCodeComments: false,
  reviewBarOpen: initialReviewBarOpen(),
  prFilters: EMPTY_PR_FILTERS,
  detailIntent: null,
  setActiveTab: (tabID) =>
    set((state) => ({
      prScope: { kind: "repos" },
      lastDeckScope:
        state.activeTabID !== tabID
          ? null
          : state.prScope.kind === "repos"
            ? state.lastDeckScope
            : state.prScope,
      prFilters: EMPTY_PR_FILTERS,
      activeTabID: tabID,
      selectedPR: null,
      linkedHistory: [],
      detailOpen: false,
      detailFullscreen: false,
      detailIntent: null,
    })),
  selectPR: (pr, preserveDetail) =>
    set((state) => ({
      selectedPR: pr,
      linkedHistory: [],
      detailOpen: pr !== null && (!preserveDetail || state.detailOpen),
      detailFullscreen: pr !== null && state.detailFullscreen,
      // A plain row click opens the document. Row actions set the intent
      // right after selecting, so a stale intent must not survive.
      detailIntent: null,
    })),
  openLinkedPR: (key) =>
    set((state) => ({
      linkedHistory: state.selectedPR
        ? [state.selectedPR, ...state.linkedHistory]
        : [],
      selectedPR: key,
      detailOpen: true,
      detailIntent: null,
    })),
  setDetailIntent: (intent) => set({ detailIntent: intent }),
  clearDetailIntent: () => set({ detailIntent: null }),
  closeDetail: () =>
    set((state) =>
      state.linkedHistory.length
        ? {
            selectedPR: state.linkedHistory[0],
            linkedHistory: state.linkedHistory.slice(1),
            detailIntent: null,
          }
        : {
            detailOpen: false,
            detailFullscreen: false,
            detailIntent: null,
            reviewBarOpen: state.detailFullscreen
              ? state.barBeforeFullscreen
              : state.reviewBarOpen,
          },
    ),
  toggleDetailFullscreen: () =>
    set((state) => ({
      detailFullscreen: !state.detailFullscreen,
      reviewBarOpen: state.detailFullscreen ? state.barBeforeFullscreen : false,
      barBeforeFullscreen: state.reviewBarOpen,
    })),
  toggleFileKind: (kind) =>
    set((state) => ({
      hiddenFileKinds: state.hiddenFileKinds.includes(kind)
        ? state.hiddenFileKinds.filter((current) => current !== kind)
        : [...state.hiddenFileKinds, kind],
    })),
  clearFileKinds: () => set({ hiddenFileKinds: [] }),
  setDiffSort: (sort) => set({ diffSort: sort }),
  setDiffMode: (mode) => set({ diffMode: mode }),
  toggleLowPriority: () =>
    set((state) => ({ hideLowPriority: !state.hideLowPriority })),
  toggleDiffComments: () =>
    set((state) => ({ showDiffComments: !state.showDiffComments })),
  setShowDiffComments: (show) => set({ showDiffComments: show }),
  toggleStripCodeComments: () =>
    set((state) => ({ stripCodeComments: !state.stripCodeComments })),
  setReviewBarOpen: (open) => set({ reviewBarOpen: open }),
  toggleReviewBar: () =>
    set((state) => ({ reviewBarOpen: !state.reviewBarOpen })),
  setFilterQuery: (query) =>
    set((state) => ({ prFilters: { ...state.prFilters, query } })),
  toggleFilterFacet: (section, value) =>
    set((state) => {
      const filters = state.prFilters;
      switch (section) {
        case "review": {
          const review = toggle(filters.review, value as ReviewState);
          return { prFilters: { ...filters, review } };
        }
        case "triageReview": {
          const triageReview = toggle(
            filters.triageReview,
            value as ArtifactStatus,
          );
          return { prFilters: { ...filters, triageReview } };
        }
        case "explain": {
          const explain = toggle(filters.explain, value as ArtifactStatus);
          return { prFilters: { ...filters, explain } };
        }
        case "checks": {
          const checks = toggle(filters.checks, value as CheckState);
          return { prFilters: { ...filters, checks } };
        }
        case "authors":
          return {
            prFilters: { ...filters, authors: toggle(filters.authors, value) },
          };
        case "repos":
          return {
            prFilters: { ...filters, repos: toggle(filters.repos, value) },
          };
      }
    }),
  toggleHideDrafts: () =>
    set((state) => ({
      prFilters: {
        ...state.prFilters,
        hideDrafts: !state.prFilters.hideDrafts,
      },
    })),
  setFilterFacet: (section, values) =>
    set((state) => {
      const filters = state.prFilters;
      switch (section) {
        case "review":
          return { prFilters: { ...filters, review: values as ReviewState[] } };
        case "triageReview":
          return {
            prFilters: {
              ...filters,
              triageReview: values as ArtifactStatus[],
            },
          };
        case "explain":
          return {
            prFilters: { ...filters, explain: values as ArtifactStatus[] },
          };
        case "checks":
          return { prFilters: { ...filters, checks: values as CheckState[] } };
        case "authors":
          return { prFilters: { ...filters, authors: values } };
        case "repos":
          return { prFilters: { ...filters, repos: values } };
      }
    }),
  clearPRFilters: () =>
    set((state) => ({
      prFilters: { ...EMPTY_PR_FILTERS, query: state.prFilters.query },
    })),
}));
