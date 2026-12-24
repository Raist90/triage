import { EyeOff, ListTree, Search, X } from "lucide-react";
import { useRef, type RefObject } from "react";
import { Chip, IconButton, MicroLabel } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import { useOverlaySide } from "../../../lib/useOverlaySide";
import type { DiffFile, WalkthroughStep } from "../../../lib/types";
import { useUIStore } from "../../../stores/ui";
import {
  DIFF_FILE_KINDS,
  FILE_KIND_LABEL,
  FILE_STATUS_MARK,
  isCosmeticFile,
  splitPath,
} from "./diffFile";
import type { DiffFileEntry, DiffSelection } from "./diffSelection";

type DiffFilesPopoverProps = {
  files: DiffFile[];
  /** Files after the kind, cosmetic and priority filters plus the search. */
  matched: DiffFileEntry[];
  selection: DiffSelection;
  filter: string;
  filterInputRef: RefObject<HTMLInputElement | null>;
  activeKey: string | null;
  focusMode: boolean;
  hasSemantic: boolean;
  showSemanticRail: boolean;
  hasPath: boolean;
  pathMode: boolean;
  steps: WalkthroughStep[];
  activeStepID?: string;
  showComments: boolean;
  stripComments: boolean;
  hideCosmetic: boolean;
  onFilterChange: (value: string) => void;
  onSelectFile: (key: string) => void;
  onSelectStep: (id: string) => void;
  onToggleFocusMode: () => void;
  onTogglePathMode: () => void;
  onToggleSemanticRail: () => void;
  onToggleComments: () => void;
  onToggleStripComments: () => void;
  onToggleHideCosmetic: () => void;
  onClearFileKinds: () => void;
  onClose: () => void;
};

/**
 * The diff's only secondary surface: every view control, search, file-kind and
 * focus filters, the review order, walkthrough steps and the file list.
 */
export function DiffFilesPopover({
  files,
  matched,
  selection,
  filter,
  filterInputRef,
  activeKey,
  focusMode,
  hasSemantic,
  showSemanticRail,
  hasPath,
  pathMode,
  steps,
  activeStepID,
  showComments,
  stripComments,
  hideCosmetic,
  onFilterChange,
  onSelectFile,
  onSelectStep,
  onToggleFocusMode,
  onTogglePathMode,
  onToggleSemanticRail,
  onToggleComments,
  onToggleStripComments,
  onToggleHideCosmetic,
  onClearFileKinds,
  onClose,
}: DiffFilesPopoverProps) {
  const hiddenKinds = useUIStore((state) => state.hiddenFileKinds);
  const toggleFileKind = useUIStore((state) => state.toggleFileKind);
  const sort = useUIStore((state) => state.diffSort);
  const setSort = useUIStore((state) => state.setDiffSort);
  const hideLowPriority = useUIStore((state) => state.hideLowPriority);
  const toggleLowPriority = useUIStore((state) => state.toggleLowPriority);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const priorityRef = useRef<HTMLButtonElement | null>(null);
  const pathRef = useRef<HTMLButtonElement | null>(null);
  const placement = useOverlaySide({
    panelRef,
    open: true,
    maxHeight: window.innerHeight * 0.7,
  });
  const kinds = DIFF_FILE_KINDS.filter(
    (kind) => selection.kindCounts[kind] > 0,
  );
  const query = filter.trim().toLowerCase();
  const visibleSteps = steps
    .map((step, index) => ({ step, index }))
    .filter(({ step }) => !query || step.title.toLowerCase().includes(query));

  const first = matched[0];
  const firstStep = visibleSteps[0]?.step;
  const footer = pathMode
    ? query
      ? `${visibleSteps.length} of ${steps.length} steps`
      : `${steps.length} ${steps.length === 1 ? "step" : "steps"}`
    : `${matched.length} of ${files.length} files`;
  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Diff options and files"
      style={{ maxHeight: placement.maxHeight }}
      className={cx(
        "absolute right-0 z-30 flex w-80 surface-in flex-col rounded-md elevated",
        placement.side === "up" ? "bottom-full mb-1" : "top-full mt-1",
      )}
    >
      <div className="flex items-center gap-2 border-b border-line p-2">
        <Search className="size-3.5 shrink-0 text-fg-faint" aria-hidden />
        <input
          ref={filterInputRef}
          type="text"
          value={filter}
          onChange={(event) => onFilterChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (pathMode) {
                if (!firstStep) return;
                onSelectStep(firstStep.id);
              } else {
                if (!first) return;
                onSelectFile(first.key);
              }
              onClose();
              return;
            }
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            if (filter) {
              onFilterChange("");
              return;
            }
            onClose();
          }}
          placeholder={pathMode ? "Filter steps" : "Filter files"}
          aria-label={pathMode ? "Filter steps" : "Filter files"}
          autoFocus
          className="h-7 min-w-0 flex-1 rounded-sm border border-line bg-surface px-2 text-meta text-fg placeholder:text-fg-faint focus:border-line-strong focus:outline-none"
        />
        <IconButton label="Close files" onClick={onClose}>
          <X className="size-3.5" aria-hidden />
        </IconButton>
      </div>

      <div className="shrink-0 border-b border-line p-2">
        <MicroLabel>View</MicroLabel>
        <div
          role="group"
          aria-label="Diff view"
          className="mt-2 flex flex-wrap gap-1"
        >
          <Chip
            active={focusMode}
            aria-pressed={focusMode}
            disabled={pathMode}
            title={
              pathMode
                ? "Steps already open one commit at a time"
                : focusMode
                  ? "Open every file"
                  : "Open one file at a time"
            }
            onClick={onToggleFocusMode}
          >
            One at a time
          </Chip>
          {hasPath ? (
            <Chip
              active={pathMode}
              aria-pressed={pathMode}
              onClick={onTogglePathMode}
            >
              <ListTree className="size-3.5" aria-hidden />
              Steps
            </Chip>
          ) : null}
          {hasSemantic ? (
            <Chip
              active={showSemanticRail}
              aria-pressed={showSemanticRail}
              onClick={onToggleSemanticRail}
            >
              Map
            </Chip>
          ) : null}
          <Chip
            active={showComments}
            aria-pressed={showComments}
            title={
              showComments ? "Hide inline comments" : "Show inline comments"
            }
            onClick={onToggleComments}
          >
            Comments
          </Chip>
          <Chip
            active={stripComments}
            aria-pressed={stripComments}
            title={stripComments ? "Show code comments" : "Strip code comments"}
            onClick={onToggleStripComments}
          >
            Code comments off
          </Chip>
          <Chip
            active={!hideCosmetic}
            aria-pressed={!hideCosmetic}
            title={
              hideCosmetic
                ? "Show cosmetic-only files"
                : "Hide cosmetic-only files"
            }
            onClick={onToggleHideCosmetic}
          >
            Cosmetic files
            {selection.cosmeticFiles > 0 ? (
              <span className="font-mono text-micro text-fg-faint tabular-nums">
                {selection.cosmeticFiles}
              </span>
            ) : null}
          </Chip>
        </div>

        {selection.hasReview ? (
          <div className="mt-2 flex items-center gap-1">
            <div
              role="radiogroup"
              aria-label="Sort diff files"
              className="flex items-center gap-1"
              onKeyDown={(event) => {
                const delta =
                  event.key === "ArrowRight" || event.key === "ArrowDown"
                    ? 1
                    : event.key === "ArrowLeft" || event.key === "ArrowUp"
                      ? -1
                      : 0;
                if (delta === 0) return;
                event.preventDefault();
                const next = sort === "priority" ? "path" : "priority";
                setSort(next);
                (next === "path" ? pathRef : priorityRef).current?.focus();
              }}
            >
              <SortRadio
                label="Priority"
                active={sort === "priority"}
                buttonRef={priorityRef}
                onClick={() => setSort("priority")}
              />
              <SortRadio
                label="Path"
                active={sort === "path"}
                buttonRef={pathRef}
                onClick={() => setSort("path")}
              />
            </div>
            {selection.lowCount > 0 ? (
              <Chip
                active={hideLowPriority}
                aria-pressed={hideLowPriority}
                onClick={toggleLowPriority}
                className="ml-auto"
              >
                Low focus
                <span className="font-mono text-micro text-fg-faint tabular-nums">
                  {selection.lowCount}
                </span>
              </Chip>
            ) : null}
          </div>
        ) : null}
      </div>

      {kinds.length > 0 || selection.hiddenByKind > 0 ? (
        <div className="shrink-0 border-b border-line p-2">
          <MicroLabel>File types</MicroLabel>
          {kinds.length > 0 ? (
            <div
              role="group"
              aria-label="Hide file types"
              className="mt-2 flex flex-wrap gap-1"
            >
              {kinds.map((kind) => (
                <Chip
                  key={kind}
                  active={hiddenKinds.includes(kind)}
                  aria-pressed={hiddenKinds.includes(kind)}
                  aria-label={`${FILE_KIND_LABEL[kind]}, ${selection.kindCounts[kind]} ${selection.kindCounts[kind] === 1 ? "file" : "files"}, ${hiddenKinds.includes(kind) ? "hidden" : "shown"}`}
                  onClick={() => toggleFileKind(kind)}
                >
                  {hiddenKinds.includes(kind) ? (
                    <EyeOff className="size-3.5 shrink-0" aria-hidden />
                  ) : null}
                  {FILE_KIND_LABEL[kind]}
                  <span className="font-mono text-micro text-fg-faint tabular-nums">
                    {selection.kindCounts[kind]}
                  </span>
                </Chip>
              ))}
            </div>
          ) : null}
          {selection.hiddenByKind > 0 ? (
            <p className="mt-2 flex items-center gap-2 font-mono text-micro text-fg-faint">
              {selection.hiddenByKind} hidden
              <button
                type="button"
                onClick={onClearFileKinds}
                className="text-fg-muted underline decoration-line-strong underline-offset-2 transition-colors hover:text-fg"
              >
                Clear
              </button>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {pathMode ? (
          visibleSteps.length === 0 ? (
            <p className="p-2 text-meta text-fg-faint">No steps match.</p>
          ) : (
            visibleSteps.map(({ step, index }) => (
              <button
                key={step.id}
                type="button"
                onClick={() => {
                  onSelectStep(step.id);
                  onClose();
                }}
                aria-current={step.id === activeStepID ? "step" : undefined}
                className={cx(
                  "flex w-full items-baseline gap-2 p-2 text-left text-meta transition-colors",
                  step.id === activeStepID
                    ? "bg-surface text-fg"
                    : "text-fg-body hover:bg-surface/60",
                )}
              >
                <span className="w-3 shrink-0 font-mono text-micro text-fg-faint tabular-nums">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate">{step.title}</span>
                <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
                  {step.files.length}
                </span>
              </button>
            ))
          )
        ) : matched.length === 0 ? (
          <p className="p-2 text-meta text-fg-faint">No files match.</p>
        ) : (
          matched.map(({ key, file }) => {
            const status = FILE_STATUS_MARK[file.status];
            const { dir, name } = splitPath(file.path);
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  onSelectFile(key);
                  onClose();
                }}
                aria-current={key === activeKey ? "location" : undefined}
                data-rail-key={key}
                className={cx(
                  "flex w-full items-center gap-2 p-2 text-left transition-colors",
                  key === activeKey ? "bg-surface" : "hover:bg-surface/60",
                )}
              >
                <span
                  className={cx(
                    "w-3.5 shrink-0 rounded-sm border text-center font-mono text-micro leading-none",
                    status.className,
                  )}
                >
                  {status.mark}
                </span>
                <span className="min-w-0 flex-1 leading-4">
                  <span
                    className={cx(
                      "block truncate font-mono text-meta",
                      key === activeKey ? "text-fg" : "text-fg-body",
                    )}
                  >
                    {name}
                  </span>
                  <span className="block truncate font-mono text-micro text-fg-faint">
                    {dir || file.path}
                  </span>
                </span>
                {isCosmeticFile(file) ? (
                  <span className="size-1 shrink-0 rounded-full bg-fg-faint" />
                ) : null}
                <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
                  <span className="text-accent">+{file.additions}</span>
                  <span className="px-1 text-line-strong">/</span>
                  <span>−{file.deletions}</span>
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="shrink-0 border-t border-line p-2 font-mono text-micro text-fg-faint tabular-nums">
        {footer}
      </div>
    </div>
  );
}

function SortRadio({
  label,
  active,
  buttonRef,
  onClick,
}: {
  label: string;
  active: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
}) {
  return (
    <Chip
      ref={buttonRef}
      role="radio"
      aria-checked={active}
      tabIndex={active ? 0 : -1}
      active={active}
      onClick={onClick}
    >
      {label}
    </Chip>
  );
}
