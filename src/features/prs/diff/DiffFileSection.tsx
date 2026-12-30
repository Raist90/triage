import { ChangeBar } from "./ChangeBar";
import { ChevronDown } from "lucide-react";
import { memo, useCallback, useLayoutEffect, useRef } from "react";
import type { DiffFile } from "../../../lib/types";
import { estimateDiffBodyHeight, splitPath } from "./diffFile";
import { useDiffCommentsContext } from "./DiffCommentsContext";
import { FilePatch } from "./DiffPatch";

const STATUS_LABEL: Record<DiffFile["status"], string> = {
  added: "Added",
  removed: "Removed",
  modified: "Modified",
  renamed: "Renamed",
};

/**
 * Memoized so a selection, jump or draft change with every file expanded only
 * re-renders the sections whose own props changed. Every prop here must stay
 * referentially stable; the parent passes shared handlers, never closures.
 * The review surface comes from context and is fixed for the diff's lifetime.
 */
export const DiffFileSection = memo(function DiffFileSection({
  file,
  fileKey,
  hunks,
  open,
  onToggle,
  onSectionRef,
  draft,
  onDraftChange,
  flash,
  mount,
  active = true,
  onBodySettled,
}: {
  active?: boolean;
  file: DiffFile;
  fileKey: string;
  /** Hunk indices a path step owns; undefined renders the whole file. */
  hunks?: number[];
  open: boolean;
  /** Stable across renders: the section supplies its own key. */
  onToggle: (fileKey: string) => void;
  /** Stable across renders: the section registers itself in the scroll map. */
  onSectionRef: (fileKey: string, element: HTMLElement | null) => void;
  /** Only the section that owns the open composer receives the draft key. */
  draft: string | null;
  onDraftChange: (key: string | null) => void;
  /** Only the target section receives the flash label. */
  flash: string | null;
  /** False until the pane's observer says this section is near the viewport. */
  mount: boolean;
  /** Reports how a lazily mounted body differs from its placeholder height. */
  onBodySettled: (fileKey: string, delta: number) => void;
}) {
  const { comments } = useDiffCommentsContext();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // Height the placeholder occupied before the body mounted. Zero once the
  // body owns the space, so later re-renders do not report twice.
  const placeholderHeight = useRef(0);
  const estimate = open && !mount ? estimateDiffBodyHeight(file, hunks) : 0;

  useLayoutEffect(() => {
    if (open && !mount) placeholderHeight.current = estimate;
  }, [open, mount, estimate]);

  // Keep the visible rows still when a body above the viewport mounts with a
  // different height than its placeholder: the parent owns the pane's scroll.
  useLayoutEffect(() => {
    const previous = placeholderHeight.current;
    if (!active || !open || !mount || previous === 0 || !bodyRef.current)
      return;
    placeholderHeight.current = 0;
    const delta = bodyRef.current.clientHeight - previous;
    if (delta !== 0) onBodySettled(fileKey, delta);
  }, [active, open, mount, fileKey, onBodySettled]);
  const { dir, name } = splitPath(file.path);
  const fileCommentCount = comments.comments.filter(
    (comment) =>
      comment.path === file.path &&
      !comment.outdated &&
      comment.line !== undefined,
  ).length;
  const meta = [
    STATUS_LABEL[file.status],
    file.oldPath ? `from ${file.oldPath}` : "",
    fileCommentCount > 0
      ? `${fileCommentCount} ${fileCommentCount === 1 ? "comment" : "comments"}`
      : "",
  ].filter(Boolean);
  const sectionRef = useCallback(
    (element: HTMLElement | null) => onSectionRef(fileKey, element),
    [fileKey, onSectionRef],
  );
  const toggle = useCallback(() => onToggle(fileKey), [fileKey, onToggle]);

  return (
    <section
      data-diff-file={fileKey}
      ref={sectionRef}
      className="min-w-0 overflow-clip rounded-panel bg-canvas"
    >
      <div className="sticky top-0 z-10 bg-canvas">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="group/file flex h-9 w-full items-center gap-2 rounded-panel border border-line/75 bg-raised px-3 text-left hover:bg-line aria-expanded:rounded-b-none aria-expanded:border-b-line motion-safe:transition-colors motion-safe:duration-100"
        >
          <ChevronDown
            className="size-3 shrink-0 -rotate-90 text-fg-muted group-aria-expanded/file:rotate-0 motion-safe:transition-transform motion-safe:duration-150"
            aria-hidden
          />
          <span className="flex min-w-0 flex-1 items-baseline truncate font-mono text-meta">
            <span className="truncate text-fg-faint">{dir}</span>
            <span className="max-w-full shrink-0 truncate font-medium text-fg">
              {name}
            </span>
          </span>
          {meta.length > 0 ? (
            <span
              title={meta.join(" · ")}
              className="hidden max-w-[46%] min-w-0 shrink truncate text-micro text-fg-faint min-[560px]:inline"
            >
              {meta.join(" · ")}
            </span>
          ) : null}
          <span className="shrink-0 font-mono text-meta text-fg-faint tabular-nums">
            <span className="text-accent">+{file.additions}</span>
            <span className="px-1 text-line-strong">/</span>
            <span className="text-danger">−{file.deletions}</span>
          </span>
          <span className="hidden @min-[640px]:flex">
            <ChangeBar additions={file.additions} deletions={file.deletions} />
          </span>
        </button>
      </div>

      {open ? (
        <div
          ref={bodyRef}
          className="overflow-clip rounded-b-panel border-x border-b border-line/75"
        >
          {mount ? (
            <FilePatch
              file={file}
              fileKey={fileKey}
              hunks={hunks}
              draft={draft}
              onDraftChange={onDraftChange}
              flash={flash}
            />
          ) : (
            <div
              aria-hidden
              className="bg-canvas"
              style={{ height: estimate }}
            />
          )}
        </div>
      ) : null}
    </section>
  );
});
