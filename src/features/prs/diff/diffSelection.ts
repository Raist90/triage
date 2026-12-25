import type { DiffFile, DiffFileKind } from "../../../lib/types";
import type { DiffSort } from "../../../stores/ui";
import {
  compareByFocus,
  DIFF_FILE_KINDS,
  fileKey,
  fileKinds,
  focusBand,
  isCosmeticFile,
} from "./diffFile";

/** A cross-tab jump target owned by PRDetail. */
export type DiffTarget = {
  path: string;
  line?: number;
  /** Scroll straight to this finding's thread instead of its hunk header. */
  findingID?: string;
  /** Scroll straight to this published comment's thread instead. */
  commentID?: number;
  token: number;
};

export type DiffFileEntry = {
  file: DiffFile;
  index: number;
  key: string;
};

export type DiffSelectionOptions = {
  reveal?: DiffFile;
  hiddenKinds: DiffFileKind[];
  hideCosmetic: boolean;
  hideLowPriority: boolean;
  sort: DiffSort;
};

export type DiffSelection = {
  kindCounts: Record<DiffFileKind, number>;
  /** Files removed because the user hid one of their kinds. */
  hiddenByKind: number;
  /** Files left after the kind filter, before the cosmetic filter. */
  kindFiltered: DiffFile[];
  cosmeticFiles: number;
  hasReview: boolean;
  highCount: number;
  lowCount: number;
  visible: DiffFileEntry[];
};

/**
 * Case-insensitive path search over a prepared rail list. Search is a rail and
 * keyboard concern, not a pane filter: the pane keeps rendering the filtered
 * files so typing does not close the patch being reviewed.
 */
export function filterDiffEntries(
  entries: DiffFileEntry[],
  query: string,
): DiffFileEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return entries;
  return entries.filter(({ file }) => file.path.toLowerCase().includes(needle));
}

/**
 * Applies the kind, cosmetic and low-focus filters, then the priority order.
 * Kept pure so the counters and the rail receive exactly the same list the
 * pane renders.
 */
export function selectDiffFiles(
  files: DiffFile[],
  options: DiffSelectionOptions,
): DiffSelection {
  const { hiddenKinds, hideCosmetic, hideLowPriority, sort } = options;

  const kindCounts = DIFF_FILE_KINDS.reduce(
    (counts, kind) => {
      counts[kind] = files.filter((file) =>
        fileKinds(file).includes(kind),
      ).length;
      return counts;
    },
    {} as Record<DiffFileKind, number>,
  );
  const matchesKind = (file: DiffFile) =>
    file === options.reveal ||
    !fileKinds(file).some((kind) => hiddenKinds.includes(kind));
  const kindFiltered = files.filter(matchesKind);
  const hiddenByKind = files.length - kindFiltered.length;
  const cosmeticFiles = kindFiltered.filter(isCosmeticFile).length;
  const hasReview = files.some((file) => file.review !== undefined);
  const highCount = files.filter((file) => focusBand(file) === "high").length;
  const baseVisible = files
    .map((file, index) => ({ file, index, key: fileKey(file, index) }))
    .filter(
      ({ file }) =>
        file === options.reveal ||
        (matchesKind(file) && !(hideCosmetic && isCosmeticFile(file))),
    );
  const lowCount = baseVisible.filter(
    ({ file }) => file.review?.band === "low",
  ).length;
  const visible = baseVisible
    .filter(
      ({ file }) =>
        file === options.reveal ||
        !(hideLowPriority && file.review?.band === "low"),
    )
    .sort((a, b) =>
      sort === "priority"
        ? compareByFocus(a.file, b.file) || a.index - b.index
        : a.index - b.index,
    );

  return {
    kindCounts,
    hiddenByKind,
    kindFiltered,
    cosmeticFiles,
    hasReview,
    highCount,
    lowCount,
    visible,
  };
}
