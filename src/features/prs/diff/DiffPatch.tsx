import { type CSSProperties, useMemo } from "react";
import type { DiffFile, DiffHunk } from "../../../lib/types";
import { useUIStore } from "../../../stores/ui";
import { buildCommentMask } from "./commentMask";
import { groupCommentsByAnchor } from "./diffAnchors";
import { newSideLines } from "./findingAnchors";
import { HunkRows } from "./DiffHunkRows";
import { RawPatch } from "./DiffRawPatch";
import { useDiffCommentsContext } from "./DiffCommentsContext";

const EMPTY_HUNKS: DiffHunk[] = [];

type FilePatchProps = {
  file: DiffFile;
  fileKey: string;
  /** Hunk indices a path step owns; undefined renders every hunk. */
  hunks?: number[];
  draft: string | null;
  onDraftChange: (key: string | null) => void;
  /** `${fileKey}:${hunkIndex}` of a hunk jump, highlighted briefly. */
  flash: string | null;
};

export function FilePatch({
  file,
  fileKey,
  hunks: scopedHunks,
  draft,
  onDraftChange,
  flash,
}: FilePatchProps) {
  const { comments } = useDiffCommentsContext();
  const stripCodeComments = useUIStore((state) => state.stripCodeComments);

  const allHunks = file.hunks ?? EMPTY_HUNKS;
  const lineNumberDigits = useMemo(() => {
    let largest = 0;
    for (const hunk of allHunks) {
      for (const line of hunk.lines ?? []) {
        largest = Math.max(largest, line.oldNumber ?? 0, line.newNumber ?? 0);
      }
    }
    return String(largest).length;
  }, [allHunks]);
  const commentMask = useMemo(
    () => (stripCodeComments ? buildCommentMask(file.path, allHunks) : null),
    [stripCodeComments, file.path, allHunks],
  );
  const visible = useMemo(
    () =>
      scopedHunks === undefined
        ? allHunks.map((hunk, index) => ({ hunk, index }))
        : scopedHunks
            .filter((index) => index >= 0 && index < allHunks.length)
            .map((index) => ({ hunk: allHunks[index], index })),
    [allHunks, scopedHunks],
  );

  // Share comment grouping across rows and draft or selection changes.
  const byAnchor = useMemo(
    () => groupCommentsByAnchor(comments.comments, file.path),
    [comments.comments, file.path],
  );
  // A finding whose comment Triage published is now the comment's job to
  // render: hide the finding thread on the line instead of stacking two copies.
  // For ownership the comment's commit is irrelevant; only an outdated anchor
  // (GitHub no longer places it on the diff) hands the line back to the
  // finding. A changed line is still marked on the comment, not the finding.
  const publishedFindingIDs = useMemo(() => {
    const ids = new Set<string>();
    for (const comment of comments.comments) {
      if (comment.findingID && !comment.outdated) {
        ids.add(comment.findingID);
      }
    }
    return ids;
  }, [comments.comments]);
  // Findings resolve their side against the whole file, not against one hunk:
  // computed once here so every hunk below agrees with the backend.
  const newLines = useMemo(() => newSideLines(allHunks), [allHunks]);
  if (file.binary) {
    return (
      <p className="bg-canvas px-3 py-2 text-meta text-fg-faint">
        Binary file changed.
      </p>
    );
  }

  if (allHunks.length === 0) {
    return <RawPatch patch={file.patch} />;
  }

  if (visible.length === 0) {
    return (
      <p className="bg-canvas px-3 py-2 text-meta text-fg-faint">
        No hunks from this step in this file.
      </p>
    );
  }

  return (
    // The @container makes this scrollport the `cqw` reference for DiffThread.
    <div className="@container overflow-x-auto bg-canvas">
      <div
        className="min-w-max font-mono text-code"
        style={
          { "--line-number-width": `${lineNumberDigits}ch` } as CSSProperties
        }
      >
        {visible.map(({ hunk, index: hunkIndex }) => (
          <div key={`${hunk.header}:${hunkIndex}`}>
            <HunkRows
              hunk={hunk}
              hunkKey={`${fileKey}:${hunkIndex}`}
              flash={flash === `${fileKey}:${hunkIndex}`}
              path={file.path}
              byAnchor={byAnchor}
              publishedFindingIDs={publishedFindingIDs}
              newLines={newLines}
              commentMask={commentMask?.[hunkIndex]}
              draft={draft}
              onDraftChange={onDraftChange}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
