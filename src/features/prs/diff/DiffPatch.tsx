import { ChevronDown } from "lucide-react";
import { type CSSProperties, useMemo, useState } from "react";
import type { DiffFile, DiffHunk, SemanticChange } from "../../../lib/types";
import { useUIStore } from "../../../stores/ui";
import { buildCommentMask } from "./commentMask";
import { ChangeAnnotation } from "./DiffAnnotation";
import { groupCommentsByAnchor } from "./diffAnchors";
import { anchorSemanticChanges, type SemanticAnchors } from "./diffFile";
import { newSideLines } from "./findingAnchors";
import { HunkRows } from "./DiffHunkRows";
import { RawPatch } from "./DiffRawPatch";
import { useDiffCommentsContext } from "./DiffCommentsContext";

const EMPTY_CHANGES: SemanticChange[] = [];
const EMPTY_HUNKS: DiffHunk[] = [];
const EMPTY_ANCHORS: SemanticAnchors = { byHunk: [], unanchored: [] };

type FilePatchProps = {
  file: DiffFile;
  fileKey: string;
  /** Hunk indices a path step owns; undefined renders every hunk. */
  hunks?: number[];
  draft: string | null;
  onDraftChange: (key: string | null) => void;
  /** `${fileKey}:${hunkIndex}` of a rail jump, highlighted briefly. */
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
  const [showUnanchored, setShowUnanchored] = useState(false);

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

  // Grouping is O(comments) and the semantic anchor pass is O(hunks × changes).
  // Both are shared by every row below, so run them once per patch change, not
  // on every draft, flash or selection render.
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
  const changes = file.semantic ?? EMPTY_CHANGES;
  const { byHunk, unanchored } = useMemo(
    () =>
      allHunks.length === 0
        ? EMPTY_ANCHORS
        : anchorSemanticChanges(file.path, allHunks, changes),
    [file.path, allHunks, changes],
  );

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
        {scopedHunks === undefined && unanchored.length > 0 ? (
          <div className="border-b border-line">
            <button
              type="button"
              onClick={() => setShowUnanchored((current) => !current)}
              aria-expanded={showUnanchored}
              className="flex h-7 w-full items-center gap-2 px-3 font-sans text-meta text-fg-faint transition-colors hover:bg-surface/60 hover:text-fg-muted"
            >
              <span className="rounded-sm border border-line-strong px-1 font-mono text-micro text-fg-muted">
                {unanchored.length}
              </span>
              unanchored semantic{" "}
              {unanchored.length === 1 ? "change" : "changes"}
              <ChevronDown
                className={`ml-auto size-3.5 transition-transform ${
                  showUnanchored ? "" : "-rotate-90"
                }`}
                aria-hidden
              />
            </button>
            {showUnanchored ? (
              <div className="pb-1">
                {unanchored.map((change, index) => (
                  <ChangeAnnotation
                    key={`${change.entityType}:${change.entityName}:${index}`}
                    change={change}
                    filePath={file.path}
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {visible.map(({ hunk, index: hunkIndex }) => (
          <div key={`${hunk.header}:${hunkIndex}`}>
            <HunkRows
              hunk={hunk}
              hunkKey={`${fileKey}:${hunkIndex}`}
              changes={byHunk[hunkIndex] ?? EMPTY_CHANGES}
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
