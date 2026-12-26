import { memo, useMemo } from "react";
import type { DiffHunk, InlineComment } from "../../../lib/types";
import { DiffThread } from "./DiffThread";
import { FindingThread } from "./FindingThread";
import { anchorFindings, findingsForFile } from "./findingAnchors";
import { anchorKey, lineAnchor, lineAnchors } from "./diffAnchors";
import { LineRow, ROW_GRID } from "./DiffLineRow";
import { useReviewFindings } from "./ReviewFindingsContext";
type HunkRowsProps = {
  hunk: DiffHunk;
  hunkKey: string;
  flash: boolean;
  path: string;
  byAnchor: Map<string, InlineComment[]>;
  /** Findings whose published comment now owns the line. */
  publishedFindingIDs: ReadonlySet<string>;
  /** New-side line numbers present anywhere in the file. */
  newLines: ReadonlySet<number>;
  /** Per-line mask: true hides a whole-line comment's code cell. */
  commentMask?: boolean[];
  draft: string | null;
  onDraftChange: (key: string | null) => void;
};

const EMPTY_COMMENTS: InlineComment[] = [];

/**
 * Memoized: the file patch above re-renders on draft and flash changes, and a
 * hunk that owns neither should not rebuild every line row.
 */
export const HunkRows = memo(function HunkRows({
  hunk,
  hunkKey,
  flash,
  path,
  byAnchor,
  publishedFindingIDs,
  newLines,
  commentMask,
  draft,
  onDraftChange,
}: HunkRowsProps) {
  const { review } = useReviewFindings();
  const findingsByLine = useMemo(() => {
    const findings = findingsForFile(review?.findings ?? [], path).filter(
      (finding) => !publishedFindingIDs.has(finding.id),
    );
    return anchorFindings(hunk, findings, newLines);
  }, [hunk, path, review, publishedFindingIDs, newLines]);

  return (
    <>
      <div
        data-diff-hunk={hunkKey}
        className={`${ROW_GRID} scroll-mt-9 bg-surface ${
          flash ? "outline -outline-offset-1 outline-accent/50" : ""
        }`}
      >
        <span className="col-span-3 select-none" />
        <span className="flex min-w-0 items-center gap-2 border-l border-line px-2 py-1 text-fg-faint select-none">
          <span className="min-w-0 truncate">
            {hunk.header}
            {hunk.section ? (
              <span className="pl-2 text-fg-muted">{hunk.section}</span>
            ) : null}
          </span>
        </span>
      </div>
      {hunk.lines.map((line, index) => {
        const anchor = lineAnchor(path, line);
        // Most files have no comments at all: skip two array allocations and a
        // sort per rendered line when the file's anchor map is empty.
        const anchorComments =
          byAnchor.size === 0
            ? EMPTY_COMMENTS
            : lineAnchors(path, line)
                .flatMap((item) => byAnchor.get(anchorKey(item)) ?? [])
                .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const findings = findingsByLine.get(index) ?? [];
        return (
          <div key={index}>
            <LineRow
              line={line}
              anchor={anchor}
              anchorComments={anchorComments}
              hiddenComment={commentMask?.[index] ?? false}
              draft={draft}
              onDraftChange={onDraftChange}
            />
            {findings.map((finding) => (
              <DiffThread key={finding.id}>
                <FindingThread finding={finding} />
              </DiffThread>
            ))}
          </div>
        );
      })}
    </>
  );
});
