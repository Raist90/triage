import type { DiffLine, InlineComment } from "../../../lib/types";

/** One commentable diff line: GitHub needs path + side + line + head commit. */
export type CommentAnchor = {
  path: string;
  side: "RIGHT" | "LEFT";
  line: number;
};

export function anchorKey(anchor: CommentAnchor): string {
  return `${anchor.path}\u0000${anchor.side}\u0000${anchor.line}`;
}

/** New comments anchor to the side the line belongs to; context defaults right. */
export function lineAnchor(path: string, line: DiffLine): CommentAnchor | null {
  if (line.kind === "del") {
    return line.oldNumber ? { path, side: "LEFT", line: line.oldNumber } : null;
  }
  return line.newNumber ? { path, side: "RIGHT", line: line.newNumber } : null;
}

/** Existing comments may sit on either side of a context line. */
export function lineAnchors(path: string, line: DiffLine): CommentAnchor[] {
  const anchors: CommentAnchor[] = [];
  if (line.oldNumber) {
    anchors.push({ path, side: "LEFT", line: line.oldNumber });
  }
  if (line.newNumber) {
    anchors.push({ path, side: "RIGHT", line: line.newNumber });
  }
  return anchors;
}

/**
 * Whether a comment still sits on the code it was written against.
 *
 * GitHub only reports a comment outdated when its line can no longer be placed
 * in the diff, which never happens to a pending review's comments: they come
 * back with a null line and an anchor reconstructed from their hunk. The text
 * of the commented line is therefore the reliable signal.
 *
 * `anchorText` is the line the comment was written on; `currentText` is the
 * line it is rendered under now. Without an anchor text (older data), a comment
 * written on a different commit than the head is the best available warning.
 */
export type CommentAnchorState = "current" | "changed" | "old";

export function commentAnchorState(
  comment: Pick<InlineComment, "anchorText" | "commitID">,
  currentText: string,
  headSHA: string,
): CommentAnchorState {
  if (comment.anchorText !== undefined) {
    return comment.anchorText === currentText ? "current" : "changed";
  }
  if (
    comment.commitID !== "" &&
    headSHA !== "" &&
    comment.commitID !== headSHA
  ) {
    return "old";
  }
  return "current";
}

/**
 * Comments for one file grouped by anchor and ordered oldest first. Comments on
 * other files, without a resolvable line, or that GitHub has already marked
 * outdated are ignored because they cannot be placed on this patch.
 *
 * The commit they were written at is deliberately not checked for placement:
 * GitHub anchors a comment to the commit it was made against, so every comment
 * carries the old SHA after a rebase or any push. The line it returns is still
 * resolved against the current diff, and a line GitHub can no longer place
 * comes back null, which is exactly `outdated`. Whether the code on that line
 * changed is a separate question, answered by `commentAnchorState`.
 */
export function groupCommentsByAnchor(
  comments: InlineComment[],
  filePath: string,
): Map<string, InlineComment[]> {
  const byAnchor = new Map<string, InlineComment[]>();
  for (const comment of comments) {
    if (
      comment.path !== filePath ||
      comment.outdated ||
      comment.line === undefined ||
      (comment.side !== "RIGHT" && comment.side !== "LEFT")
    ) {
      continue;
    }
    const anchor: CommentAnchor = {
      path: comment.path,
      side: comment.side,
      line: comment.line,
    };
    const key = anchorKey(anchor);
    const bucket = byAnchor.get(key);
    if (bucket) bucket.push(comment);
    else byAnchor.set(key, [comment]);
  }
  for (const bucket of byAnchor.values()) {
    bucket.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  return byAnchor;
}
