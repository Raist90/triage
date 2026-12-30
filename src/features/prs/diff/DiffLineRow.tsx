import { EyeOff, MessageSquarePlus } from "lucide-react";
import { cx } from "../../../lib/cx";
import type { DiffLine, InlineComment } from "../../../lib/types";
import { anchorKey, type CommentAnchor } from "./diffAnchors";
import { codeClasses, rowTint, spanClasses } from "./diffRows";
import { CommentComposer } from "./DiffCommentComposer";
import { useDiffCommentsContext } from "./DiffCommentsContext";
import { InlineCommentRow } from "./DiffInlineCommentRow";
import { DiffThread } from "./DiffThread";

export const ROW_GRID =
  "grid grid-cols-[1.5rem_repeat(2,calc(var(--line-number-width)+0.5rem))_auto]";

type LineRowProps = {
  line: DiffLine;
  anchor: CommentAnchor | null;
  anchorComments: InlineComment[];
  /** True when this is a whole-line comment the user chose to mask. */
  hiddenComment?: boolean;
  draft: string | null;
  onDraftChange: (key: string | null) => void;
};

export function LineRow({
  line,
  anchor,
  anchorComments,
  hiddenComment = false,
  draft,
  onDraftChange,
}: LineRowProps) {
  const { canComment, showComments, viewerLogin } = useDiffCommentsContext();
  const gutter = "px-1 text-right text-fg-faint select-none";
  const key = anchor ? anchorKey(anchor) : null;
  const composing = showComments && key !== null && draft === key;
  const thread = showComments ? anchorComments : [];

  return (
    <>
      <div
        className={`group ${ROW_GRID} ${rowTint(line.kind)}`}
        data-comment-hidden={hiddenComment ? "true" : undefined}
      >
        <span className="flex items-center justify-center select-none">
          {showComments && anchor && canComment ? (
            <button
              type="button"
              onClick={() => onDraftChange(composing ? null : key)}
              aria-label={composing ? "Cancel comment" : "Comment on this line"}
              title={composing ? "Cancel comment" : "Comment on this line"}
              className="flex size-5 items-center justify-center rounded-sm text-fg-faint opacity-0 transition-opacity group-hover:opacity-100 hover:bg-surface hover:text-fg focus-visible:opacity-100"
            >
              <MessageSquarePlus className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </span>
        <span className={gutter}>{line.oldNumber || ""}</span>
        <span className={gutter}>{line.newNumber || ""}</span>
        <span
          className={`${codeClasses(line.kind)} border-l border-line px-2 whitespace-pre`}
        >
          <LineContent line={line} hidden={hiddenComment} />
        </span>
      </div>

      {thread.length > 0 ? (
        <DiffThread>
          <div
            className={cx(
              "border-l-2 px-3 py-2",
              thread.some((comment) => comment.pending)
                ? "border-l-accent"
                : "border-l-line-strong",
            )}
          >
            <div className="flex flex-col gap-3">
              {thread.map((comment) => (
                <InlineCommentRow
                  key={comment.id}
                  comment={comment}
                  currentText={line.text}
                  canDelete={
                    viewerLogin !== undefined &&
                    viewerLogin !== "" &&
                    comment.author.toLowerCase() === viewerLogin.toLowerCase()
                  }
                />
              ))}
            </div>
          </div>
        </DiffThread>
      ) : null}

      {canComment && composing && anchor ? (
        <DiffThread>
          <div className="border-l-2 border-l-accent px-3 py-2">
            <CommentComposer
              anchor={anchor}
              onDone={() => onDraftChange(null)}
            />
          </div>
        </DiffThread>
      ) : null}
    </>
  );
}

function LineContent({ line, hidden }: { line: DiffLine; hidden: boolean }) {
  if (hidden) return <HiddenCommentMarker />;
  if (line.spans?.length) {
    return (
      <>
        {line.spans.map((span, index) => (
          <span
            key={index}
            className={spanClasses(line.kind, span) || undefined}
          >
            {span.text}
          </span>
        ))}
      </>
    );
  }
  return <>{line.text === "" ? " " : line.text}</>;
}

function HiddenCommentMarker() {
  return (
    <span className="text-fg-faint" title="Comment line hidden" aria-hidden>
      <EyeOff className="inline size-3 align-[-2px]" />
    </span>
  );
}
