import type { DiffFile, DiffFileKind, DiffHunk } from "../../../lib/types";
import { newSideLines } from "./findingAnchors";

/** Stable identity for a file entry in the diff list. */
export function fileKey(file: DiffFile, index: number): string {
  return `${file.path}:${index}`;
}

/** Deterministic focus rank from the Go side. 0 means unranked. */
function focusScore(file: DiffFile): number {
  return file.review?.score ?? 0;
}

export function focusBand(file: DiffFile): "high" | "medium" | "low" {
  return file.review?.band ?? "low";
}

export function compareByFocus(a: DiffFile, b: DiffFile): number {
  return focusScore(b) - focusScore(a);
}

/** Order matches the order of the chips in the diff sidebar. */
export const DIFF_FILE_KINDS: DiffFileKind[] = ["test", "docs", "generated"];

export const FILE_KIND_LABEL: Record<DiffFileKind, string> = {
  test: "Tests",
  docs: "Docs",
  generated: "Generated",
};

/** Every category this path belongs to, classified by the Go side. */
export function fileKinds(file: DiffFile): DiffFileKind[] {
  const declared = file.kinds ?? [];
  return DIFF_FILE_KINDS.filter((kind) => declared.includes(kind));
}

export const FILE_STATUS_MARK: Record<
  DiffFile["status"],
  { mark: string; className: string }
> = {
  added: { mark: "A", className: "border-accent/40 text-accent" },
  removed: { mark: "D", className: "border-danger/40 text-danger" },
  modified: { mark: "M", className: "border-line-strong text-fg-muted" },
  renamed: { mark: "R", className: "border-line-strong text-fg-muted" },
};

/**
 * Index of the hunk a line belongs to. Shared by the review snippet and the
 * diff jump so both land on the same hunk. The side is resolved once for the
 * whole file, exactly like `anchorFindings`: the new side wins when any hunk
 * carries the line there, and only a file with no new side falls back to the
 * old side. Containing hunk first, then the nearest hunk on that side with no
 * distance cap.
 */
export function findHunkIndex(
  file: DiffFile,
  line: number | undefined,
): number | undefined {
  const hunks = file.hunks ?? [];
  if (hunks.length === 0 || line === undefined || line < 1) return undefined;

  const side = newSideLines(hunks).has(line) ? "new" : "old";
  const containing = hunks.findIndex((hunk) =>
    hunk.lines.some((candidate) =>
      side === "new"
        ? candidate.newNumber === line
        : candidate.oldNumber === line,
    ),
  );
  if (containing >= 0) return containing;

  let best: number | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  hunks.forEach((hunk, index) => {
    const distance = hunkDistance(hunk, line, side);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });
  return best;
}

/** Lines between `line` and the nearest edge of one side of a hunk. */
function hunkDistance(
  hunk: DiffHunk,
  line: number,
  side: "new" | "old",
): number {
  const start = side === "new" ? hunk.newStart : hunk.oldStart;
  const count = side === "new" ? hunk.newCount : hunk.oldCount;
  if (count <= 0) return Number.POSITIVE_INFINITY;
  const end = start + Math.max(count - 1, 0);
  return line < start ? start - line : Math.max(line - end, 0);
}

/**
 * Fixed row metrics from `src/index.css`: `text-code` is 12/20px, and a hunk
 * header row is one line plus `py-1`. Comment threads, and finding patches add variable height, so this is a floor the mounted body
 * corrects through scroll compensation.
 */
const LINE_HEIGHT = 20;
const HUNK_HEADER_HEIGHT = 28;
const BODY_BORDER = 1;

/**
 * Height of a file's rendered body before it mounts. Used by the lazy body
 * placeholder so an unrendered file still occupies roughly its real space and
 * the pane's scrollbar matches the fully expanded diff.
 */
export function estimateDiffBodyHeight(
  file: DiffFile,
  scopedHunks?: number[],
): number {
  if (file.binary) return BODY_BORDER + 32;
  const all = file.hunks ?? [];
  const rendered =
    scopedHunks === undefined
      ? all
      : scopedHunks.flatMap((index) =>
          index >= 0 && index < all.length ? [all[index]] : [],
        );
  if (rendered.length === 0) {
    const lines = Math.max(1, file.patch.split("\n").length);
    return BODY_BORDER + lines * LINE_HEIGHT;
  }
  let height = BODY_BORDER;
  for (const hunk of rendered) {
    height += HUNK_HEADER_HEIGHT + hunk.lines.length * LINE_HEIGHT;
  }
  return height;
}

export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/");
  if (slash === -1) return { dir: "", name: path };
  return { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}
