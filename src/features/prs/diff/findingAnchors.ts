import type { DiffHunk, ReviewFinding } from "../../../lib/types";

/**
 * New-side line numbers present anywhere in the file.
 *
 * The backend resolves a finding's comment side per line (`CommentTarget`):
 * the new side wins when that line exists in the head, and only a line absent
 * from the new side falls back to the old side. The diff must decide the same
 * way, before it looks at a single hunk, or a finding filed on the head can
 * also match an unrelated deletion elsewhere that happens to carry the same
 * number.
 */
export function newSideLines(hunks: DiffHunk[]): ReadonlySet<number> {
  const lines = new Set<number>();
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.newNumber !== undefined) lines.add(line.newNumber);
    }
  }
  return lines;
}

/**
 * Findings grouped by the physical diff line they sit under.
 *
 * The key is the line's index inside the hunk, not a line number: a replaced
 * line produces one deletion row and one addition row that both carry the same
 * number, and a finding must render once. The side is decided per file from
 * `newLines`, then matched only on that side inside this hunk, so a finding can
 * never land in a different hunk than the comment it publishes to.
 */
export function anchorFindings(
  hunk: DiffHunk,
  findings: ReviewFinding[],
  newLines: ReadonlySet<number>,
): Map<number, ReviewFinding[]> {
  const byLine = new Map<number, ReviewFinding[]>();
  if (findings.length === 0) return byLine;

  for (const finding of findings) {
    const index = newLines.has(finding.line)
      ? hunk.lines.findIndex((line) => line.newNumber === finding.line)
      : hunk.lines.findIndex((line) => line.oldNumber === finding.line);
    if (index < 0) continue;
    const bucket = byLine.get(index);
    if (bucket) bucket.push(finding);
    else byLine.set(index, [finding]);
  }
  return byLine;
}

/** Findings for one file, ignoring files the review did not touch. */
export function findingsForFile(
  findings: ReviewFinding[],
  path: string,
): ReviewFinding[] {
  return findings.filter((finding) => finding.file === path);
}
