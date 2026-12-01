import type {
  DiffFile,
  DiffFileKind,
  DiffHunk,
  SemanticChange,
} from "../../../lib/types";
import { newSideLines } from "./findingAnchors";

/** Stable identity for a file entry in the diff list. */
export function fileKey(file: DiffFile, index: number): string {
  return `${file.path}:${index}`;
}

/** A file whose only sem changes are formatting, whitespace, or comments. */
export function isCosmeticFile(file: DiffFile): boolean {
  const changes = file.semantic ?? [];
  return changes.length > 0 && changes.every((change) => change.cosmetic);
}

/** Deterministic focus rank from the Go side. 0 means unranked. */
export function focusScore(file: DiffFile): number {
  return file.review?.score ?? 0;
}

export function focusBand(file: DiffFile): "high" | "medium" | "low" {
  return file.review?.band ?? "low";
}

export function compareByFocus(a: DiffFile, b: DiffFile): number {
  return focusScore(b) - focusScore(a);
}

/**
 * Plain-language reasons behind a file's score. Counts arrive numeric so the
 * copy lives here, not in the Go scorer.
 */
export function reviewSignals(file: DiffFile): string[] {
  const signals = file.review?.signals;
  if (!signals) return [];

  const labels: string[] = [];
  if (signals.deletes) {
    labels.push(`deletes ${signals.deletes}`);
  }
  if (signals.rewrites) {
    labels.push(
      `${signals.rewrites} rewrite${signals.rewrites === 1 ? "" : "s"}`,
    );
  }
  if (signals.renameRipples) {
    labels.push(
      `rename ripples into ${signals.renameRipples} file${signals.renameRipples === 1 ? "" : "s"}`,
    );
  }
  if (signals.moduleOnly) labels.push("module-level only");
  if (signals.cosmeticOnly) labels.push("cosmetic only");
  if (signals.noTests) labels.push("no tests changed");
  return labels;
}

export type SemanticAnchors = {
  byHunk: SemanticChange[][];
  unanchored: SemanticChange[];
};

/**
 * Assigns every sem change to at most one hunk. sem reports entity ranges that
 * can span several hunks, so matching on range alone would repeat the same
 * annotation above every hunk in a large function. Prefer the first hunk that
 * changed a line inside the entity, then fall back to range overlap.
 */
export function anchorSemanticChanges(
  path: string,
  hunks: DiffHunk[],
  changes: SemanticChange[],
): SemanticAnchors {
  const byHunk = hunks.map(() => [] as SemanticChange[]);
  const unanchored: SemanticChange[] = [];

  for (const change of changes) {
    let target = hunks.findIndex((hunk) => touchesChangedLine(hunk, change));
    if (target < 0) {
      target = hunks.findIndex((hunk) => touchesRange(hunk, change, path));
    }
    if (target >= 0) byHunk[target].push(change);
    else unanchored.push(change);
  }

  return { byHunk, unanchored };
}

function touchesChangedLine(hunk: DiffHunk, change: SemanticChange): boolean {
  return hunk.lines.some(
    (line) =>
      (line.kind === "add" &&
        inRange(line.newNumber, change.startLine, change.endLine)) ||
      (line.kind === "del" &&
        inRange(line.oldNumber, change.oldStartLine, change.oldEndLine)),
  );
}

function touchesRange(
  hunk: DiffHunk,
  change: SemanticChange,
  path: string,
): boolean {
  // A move's old range belongs to the source file; only the new range is
  // local to this file.
  const sameFile = !change.oldFilePath || change.oldFilePath === path;
  return (
    rangeOverlaps(
      hunk.newStart,
      hunk.newCount,
      change.startLine,
      change.endLine,
    ) ||
    (sameFile &&
      rangeOverlaps(
        hunk.oldStart,
        hunk.oldCount,
        change.oldStartLine,
        change.oldEndLine,
      ))
  );
}

function rangeOverlaps(
  start: number,
  count: number,
  changeStart?: number,
  changeEnd?: number,
): boolean {
  if (!changeStart || count <= 0) return false;
  const end = Math.max(changeEnd || changeStart, changeStart);
  return changeStart <= start + count - 1 && end >= start;
}

function inRange(line?: number, start?: number, end?: number): boolean {
  if (!line || !start) return false;
  return line >= start && line <= Math.max(end || start, start);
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
 * header row is one line plus `py-1`. Comment threads, finding patches and the
 * open semantic rows add variable height, so this is a floor the mounted body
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
  // The whole-file view puts unanchored semantic changes behind one row.
  const changes = file.semantic ?? [];
  if (scopedHunks === undefined && changes.length > 0) {
    const { unanchored } = anchorSemanticChanges(file.path, all, changes);
    if (unanchored.length > 0) height += HUNK_HEADER_HEIGHT;
  }
  return height;
}

export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/");
  if (slash === -1) return { dir: "", name: path };
  return { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}
