import { EyeOff, ListTree, Search, X } from "lucide-react";
import { useRef, type ComponentProps, type RefObject } from "react";
import { Button } from "../../../components/ui";
import { describeError } from "../../../lib/api";
import { cx } from "../../../lib/cx";
import { formatAgo } from "../../../lib/time";
import { useOverlaySide } from "../../../lib/useOverlaySide";
import type { DiffFile, PRCommit, WalkthroughStep } from "../../../lib/types";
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
  hasCommits: boolean;
  pathMode: boolean;
  commitMode: boolean;
  steps: WalkthroughStep[];
  activeStepID?: string;
  commits: PRCommit[];
  commitsTruncated: boolean;
  commitsLoading: boolean;
  commitsError: Error | null;
  activeCommitSHA: string | null;
  onFilterChange: (value: string) => void;
  onSelectFile: (key: string) => void;
  onSelectStep: (id: string) => void;
  onSelectCommit: (sha: string) => void;
  onToggleFocusMode: () => void;
  onTogglePathMode: () => void;
  onToggleCommitMode: () => void;
  onRetryCommits: () => void;
  onToggleSemanticRail: () => void;
  onClearFileKinds: () => void;
  onClose: () => void;
};

/**
 * The diff's only secondary surface: search, file-kind and focus filters, the
 * review order, walkthrough steps and the file list. It replaces the old rail
 * without dropping any of its controls.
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
  hasCommits,
  pathMode,
  commitMode,
  steps,
  activeStepID,
  commits,
  commitsTruncated,
  commitsLoading,
  commitsError,
  activeCommitSHA,
  onFilterChange,
  onSelectFile,
  onSelectStep,
  onSelectCommit,
  onToggleFocusMode,
  onTogglePathMode,
  onToggleCommitMode,
  onRetryCommits,
  onToggleSemanticRail,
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
  const visibleCommits = commits.filter(
    (commit) =>
      !query ||
      commit.title.toLowerCase().includes(query) ||
      commit.sha.slice(0, 7).toLowerCase().includes(query),
  );

  const first = matched[0];
  const firstStep = visibleSteps[0]?.step;
  const firstCommit = visibleCommits[0];
  const footer = commitMode
    ? query
      ? `${visibleCommits.length} of ${commits.length} ${commits.length === 1 ? "commit" : "commits"}`
      : `${commits.length} ${commits.length === 1 ? "commit" : "commits"}`
    : pathMode
      ? query
        ? `${visibleSteps.length} of ${steps.length} steps`
        : `${steps.length} ${steps.length === 1 ? "step" : "steps"}`
      : `${matched.length} of ${files.length} files`;
  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Diff files"
      style={{ maxHeight: placement.maxHeight }}
      className={cx(
        "absolute right-0 z-30 flex w-80 surface-in flex-col rounded-md border border-line-strong elevated",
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
              if (commitMode) {
                if (!firstCommit) return;
                onSelectCommit(firstCommit.sha);
              } else if (pathMode) {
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
          placeholder={
            commitMode
              ? "Filter commits"
              : pathMode
                ? "Filter steps"
                : "Filter files"
          }
          aria-label={
            commitMode
              ? "Filter commits"
              : pathMode
                ? "Filter steps"
                : "Filter files"
          }
          autoFocus
          className="h-7 min-w-0 flex-1 rounded-sm border border-line bg-surface px-2 text-meta text-fg placeholder:text-fg-faint focus:border-line-strong focus:outline-none"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close files"
          className="flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-faint transition-colors hover:bg-surface hover:text-fg"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>

      {commitMode ? (
        <div className="shrink-0 border-b border-line p-2">
          <p className="text-meta text-fg-faint">
            Commits show one commit at a time. Comments and findings appear in
            Files mode.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <Chip
              active={focusMode}
              aria-pressed={focusMode}
              title={focusMode ? "Open every file" : "Open one file at a time"}
              onClick={onToggleFocusMode}
            >
              One at a time
            </Chip>
            {hasPath ? (
              <Chip
                active={false}
                aria-pressed={false}
                onClick={onTogglePathMode}
              >
                <ListTree className="size-3.5" aria-hidden />
                Steps
              </Chip>
            ) : null}
            {hasCommits ? (
              <Chip
                active={commitMode}
                aria-pressed={commitMode}
                onClick={onToggleCommitMode}
              >
                Commits
              </Chip>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="shrink-0 border-b border-line p-2">
          {kinds.length > 0 ? (
            <div
              role="group"
              aria-label="Hide file types"
              className="flex flex-wrap gap-1"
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

          <div className="mt-2 flex flex-wrap items-center gap-1">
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
            {hasCommits ? (
              <Chip
                active={false}
                aria-pressed={false}
                onClick={onToggleCommitMode}
              >
                Commits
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
            {selection.cosmeticFiles > 0 ? (
              <span className="ml-auto font-mono text-micro text-fg-faint tabular-nums">
                {selection.cosmeticFiles} cosmetic
              </span>
            ) : null}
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
      )}

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {commitMode ? (
          commitsError ? (
            <div
              role="alert"
              className="m-2 rounded-md border border-line p-2 text-meta text-fg-faint"
            >
              <p className="text-fg-muted">Can’t load commits.</p>
              <p className="mt-1">{describeError(commitsError)}</p>
              <Button
                variant="outline"
                onClick={onRetryCommits}
                className="mt-2"
              >
                Retry
              </Button>
            </div>
          ) : commitsLoading && commits.length === 0 ? (
            <p className="p-2 text-meta text-fg-faint">Loading commits…</p>
          ) : visibleCommits.length === 0 ? (
            <p className="p-2 text-meta text-fg-faint">No commits match.</p>
          ) : (
            visibleCommits.map((commit) => (
              <button
                key={commit.sha}
                type="button"
                onClick={() => {
                  onSelectCommit(commit.sha);
                  onClose();
                }}
                aria-current={
                  commit.sha === activeCommitSHA ? "step" : undefined
                }
                title={`${commit.sha} · ${commit.committedAt}`}
                className={cx(
                  "flex w-full items-start gap-2 px-2 py-1.5 text-left transition-colors",
                  commit.sha === activeCommitSHA
                    ? "bg-surface"
                    : "hover:bg-surface/60",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="shrink-0 font-mono text-micro text-fg-faint tabular-nums">
                      {commit.sha.slice(0, 7)}
                    </span>
                    <span
                      className={cx(
                        "min-w-0 flex-1 truncate text-meta",
                        commit.sha === activeCommitSHA
                          ? "text-fg"
                          : "text-fg-body",
                      )}
                    >
                      {commit.title}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-meta text-fg-faint">
                    {[commit.author, formatAgo(commit.committedAt)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </button>
            ))
          )
        ) : pathMode ? (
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
                  "flex w-full items-baseline gap-2 px-2 py-1.5 text-left text-meta transition-colors",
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
                  "flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors",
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
                  <span className="px-0.5 text-line-strong">/</span>
                  <span>−{file.deletions}</span>
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="shrink-0 border-t border-line px-2 py-1.5 font-mono text-micro text-fg-faint tabular-nums">
        {footer}
        {commitMode && commitsTruncated ? (
          <span className="ml-1">· truncated</span>
        ) : null}
      </div>
    </div>
  );
}

const CHIP_BASE =
  "inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border px-2 text-meta transition-colors disabled:cursor-not-allowed disabled:opacity-45";
const CHIP_ACTIVE = "border-line-strong bg-surface text-fg";
const CHIP_IDLE =
  "border-line text-fg-faint hover:border-line-strong hover:text-fg";

function Chip({
  active,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & { active: boolean }) {
  return (
    <button
      type={type}
      className={cx(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE, className)}
      {...props}
    />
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
