import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "../../../lib/cx";
import type { DiffFile, PR, PRCommit, Walkthrough } from "../../../lib/types";
import { scrollEdgeClass, useScrollEdges } from "../../../lib/useScrollEdges";
import { useUIStore } from "../../../stores/ui";
import { CommitPaneNotice } from "./CommitPaneNotice";
import { DiffCommentsContext } from "./DiffCommentsContext";
import { DiffEmptyNotice } from "./DiffEmptyNotice";
import { isCosmeticFile } from "./diffFile";
import { DiffFileSection } from "./DiffFileSection";
import { DiffFilesPopover } from "./DiffFilesPopover";
import {
  filterDiffEntries,
  selectDiffFiles,
  type DiffTarget,
} from "./diffSelection";
import { DiffStrip } from "./DiffStrip";
import { selectCommitPaneStatus, selectCommitView } from "./commits";
import { selectDiffPane, selectEmptyNotice, selectPathView } from "./diffPane";
import {
  ReviewFindingsContext,
  useReviewFindings,
} from "./ReviewFindingsContext";
import { SemanticRail } from "./SemanticRail";
import type { CommitsController } from "./useCommits";
import type { DiffCommentsController } from "./useDiffComments";
import { useDiffFocusTarget } from "./useDiffFocusTarget";
import { useDiffMounts, canLazyMount } from "./useDiffMounts";
import { useDiffModeToggles } from "./useDiffModes";
import { useDiffNavigation } from "./useDiffNavigation";
import type { PathFileEntry } from "./walkthrough";

export type { DiffTarget } from "./diffSelection";

const EMPTY_FILES: DiffFile[] = [];
const EMPTY_COMMITS: PRCommit[] = [];
const EMPTY_COMMENTS_CONTROLLER: DiffCommentsController = {
  comments: [],
  pending: false,
  deletingID: null,
  submit: async () => null,
  remove: async () => null,
};
const EMPTY_FINDINGS = { stale: false };
const NOOP_SELECT = () => {};

/**
 * One scroll: the strip, then every file as a 44px sticky header. The old file
 * rail is gone; its search, filters and walkthrough live in the Files popover.
 */
export function DiffView({
  pr,
  files,
  semanticAvailable,
  walkthrough,
  comments,
  commits,
  headSHA,
  canComment,
  viewerLogin,
  focusTarget,
}: {
  pr: PR;
  files: DiffFile[];
  semanticAvailable: boolean;
  walkthrough?: Walkthrough;
  comments: DiffCommentsController;
  /** Present when PRDetail owns the per-PR commit walkthrough controller. */
  commits?: CommitsController;
  headSHA: string;
  canComment: boolean;
  viewerLogin?: string;
  /** Open this file and hunk once. The token re-triggers the same target. */
  focusTarget?: DiffTarget;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // Null means "no explicit choice": cosmetic files stay hidden unless the
  // focused finding lives in one, in which case its file must be reachable.
  const [showCosmetic, setShowCosmetic] = useState<boolean | null>(null);
  const [filter, setFilter] = useState("");
  const [focusMode, setFocusMode] = useState(true);
  const [openFilesRequest, setOpenFilesRequest] = useState(0);
  const openFiles = useCallback(
    () => setOpenFilesRequest((current) => current + 1),
    [],
  );

  const hiddenKinds = useUIStore((state) => state.hiddenFileKinds);
  const clearFileKinds = useUIStore((state) => state.clearFileKinds);
  const diffSort = useUIStore((state) => state.diffSort);
  const hideLowPriority = useUIStore((state) => state.hideLowPriority);
  const toggleLowPriority = useUIStore((state) => state.toggleLowPriority);
  const showSemanticRail = useUIStore((state) => state.showSemanticRail);
  const toggleSemanticRail = useUIStore((state) => state.toggleSemanticRail);
  const showDiffComments = useUIStore((state) => state.showDiffComments);
  const toggleDiffComments = useUIStore((state) => state.toggleDiffComments);
  const stripCodeComments = useUIStore((state) => state.stripCodeComments);
  const toggleStripCodeComments = useUIStore(
    (state) => state.toggleStripCodeComments,
  );
  const diffMode = useUIStore((state) => state.diffMode);
  const setDiffMode = useUIStore((state) => state.setDiffMode);
  const outerFindings = useReviewFindings();

  // A finding clicked in the review bar must land on its thread even when the
  // default cosmetic filter hid the file. That default is not an explicit
  // choice, so a focused cosmetic file reveals its kind; the EyeOff control
  // still writes an explicit choice that wins.
  const focusTargetFile = focusTarget
    ? files.find(
        (file) =>
          file.path === focusTarget.path || file.oldPath === focusTarget.path,
      )
    : undefined;
  const focusNeedsCosmetic =
    focusTargetFile !== undefined && isCosmeticFile(focusTargetFile);
  const hideCosmetic =
    showCosmetic === null ? !focusNeedsCosmetic : !showCosmetic;

  // Filters and the priority sort are pure but O(files); a selection render
  // must not recompute them.
  const selection = useMemo(
    () =>
      selectDiffFiles(files, {
        hiddenKinds,
        hideCosmetic,
        hideLowPriority,
        sort: diffSort,
      }),
    [files, hiddenKinds, hideCosmetic, hideLowPriority, diffSort],
  );
  const { visible } = selection;

  // Search narrows the popover list and the keyboard walk, never the pane:
  // typing must not close the patch being reviewed.
  const matched = useMemo(
    () => filterDiffEntries(visible, filter),
    [visible, filter],
  );

  const [activeStepID, setActiveStepID] = useState<string | null>(null);
  const pathView = useMemo(
    () => selectPathView(files, walkthrough, activeStepID),
    [files, walkthrough, activeStepID],
  );
  const hasPath = pathView.steps.length > 0;
  const activeSHA = commits?.activeSHA ?? null;
  const commitList = commits?.commits ?? EMPTY_COMMITS;
  const commitFiles = commits?.diff?.files ?? EMPTY_FILES;
  const commitView = useMemo(
    () =>
      selectCommitView({
        commits: commitList,
        files: commitFiles,
        activeSHA,
      }),
    [commitList, commitFiles, activeSHA],
  );
  const hasCommitController = commits !== undefined;
  const selectCommit = commits?.selectCommit ?? NOOP_SELECT;
  const model = useMemo(
    () =>
      selectDiffPane({
        diffMode,
        commitCount: pr.commitCount,
        visible,
        matched,
        pathView,
        onSelectStep: setActiveStepID,
        commitView: hasCommitController ? commitView : undefined,
        onSelectCommit: selectCommit,
      }),
    [
      diffMode,
      pr.commitCount,
      visible,
      matched,
      pathView,
      setActiveStepID,
      hasCommitController,
      commitView,
      selectCommit,
    ],
  );
  const commitMode = model.kind === "commits";
  const pathMode = model.kind === "steps";
  const commitDiff =
    commitMode && commits?.diff && commits.diff.sha === activeSHA
      ? commits.diff
      : undefined;
  const commitStats = commitDiff
    ? {
        changedFiles: commitDiff.files.length,
        additions: commitDiff.additions,
        deletions: commitDiff.deletions,
      }
    : undefined;
  const paneEntries = model.entries;
  const navFirstKey = model.navEntries[0]?.key ?? null;
  const hasCommits = pr.commitCount > 0;

  const {
    activeKey,
    expanded,
    flash,
    paneRef,
    filterInputRef,
    sectionRefs,
    selectFile,
    selectHunk,
    toggleFile,
    expandFiles,
    handleScroll,
    releaseScrollLock,
  } = useDiffNavigation({
    visible: model.navEntries,
    visibleSignature: model.signature,
    firstVisibleKey: navFirstKey,
    focusModeApplies: model.focusModeApplies,
    focusMode,
    openFilter: openFiles,
    stepNavigation: model.stepNavigation,
    focusTarget,
  });
  const { mounted, resetMounts, onSectionRef, onBodySettled } = useDiffMounts(
    paneRef,
    sectionRefs,
  );
  const leaveCommitsForFocus = useCallback(() => {
    setFilter("");
    setDiffMode("files");
  }, [setDiffMode]);
  useDiffFocusTarget({
    focusTarget,
    focusTargetFile,
    walkthrough,
    activeStep: model.kind === "steps" ? model.activeStep : undefined,
    commitMode,
    onSelectStep: setActiveStepID,
    onLeaveCommits: leaveCommitsForFocus,
    resetMounts,
  });
  const { toggleFocusMode, toggleStepsMode, toggleCommitsMode } =
    useDiffModeToggles({
      kind: model.kind,
      focusMode,
      visible,
      setDiffMode,
      setFilter,
      setFocusMode,
      expandFiles,
      resetMounts,
    });

  // Focus mode is a navigation policy, so its expand/collapse runs in a
  // passive effect inside useDiffNavigation. Reset mounts in a later effect so
  // the layout measurement sees the expanded file heights, not collapsed
  // headers that fit inside the observer margin.
  const previousFocusMode = useRef(focusMode);
  useEffect(() => {
    if (previousFocusMode.current === focusMode) return;
    previousFocusMode.current = focusMode;
    if (model.kind === "files") resetMounts();
  }, [focusMode, model.kind, resetMounts]);

  // A step is a grouped unit, so opening it always shows its files together.
  // Focus mode is a file-list policy and does not apply here; the user can
  // still collapse individual files afterwards.
  const stepID = model.kind === "steps" ? model.activeStep?.id : undefined;
  useEffect(() => {
    if (model.kind !== "steps") return;
    expandFiles(pathView.entries.map((entry) => entry.key));
    if (paneRef.current) paneRef.current.scrollTop = 0;
    resetMounts();
  }, [model.kind, stepID, pathView.entries, expandFiles, paneRef, resetMounts]);

  // A commit opens with every file expanded and the pane at the top. The
  // effect re-runs when the active commit or its file list changes.
  useEffect(() => {
    if (model.kind !== "commits") return;
    expandFiles(commitView.entries.map((entry) => entry.key));
    if (paneRef.current) paneRef.current.scrollTop = 0;
    resetMounts();
  }, [
    model.kind,
    activeSHA,
    commitView.entries,
    expandFiles,
    paneRef,
    resetMounts,
  ]);

  const scrollEdges = useScrollEdges(paneRef);

  const railLayoutKey = useMemo(
    () =>
      paneEntries
        .map(
          ({ key, file }) =>
            `${key}:${expanded.has(key) ? "open" : "closed"}:${file.semantic?.length ?? 0}`,
        )
        .join("\u0000"),
    [paneEntries, expanded],
  );
  const hasSemantic = useMemo(
    () =>
      !commitMode &&
      semanticAvailable &&
      files.some((file) => (file.semantic?.length ?? 0) > 0),
    [commitMode, semanticAvailable, files],
  );
  const visibleSemantic = useMemo(
    () =>
      !commitMode &&
      hasSemantic &&
      paneEntries.some(({ file }) => (file.semantic?.length ?? 0) > 0),
    [commitMode, hasSemantic, paneEntries],
  );

  const commentsValue = useMemo(
    () =>
      commitMode
        ? {
            comments: EMPTY_COMMENTS_CONTROLLER,
            headSHA: "",
            canComment: false,
            viewerLogin: undefined,
            showComments: false,
          }
        : {
            comments,
            headSHA,
            canComment,
            viewerLogin,
            showComments: showDiffComments,
          },
    [commitMode, comments, headSHA, canComment, viewerLogin, showDiffComments],
  );

  // Only the section that owns the open composer needs the draft key. The key
  // is `${path}\u0000${side}\u0000${line}`.
  const draftSeparator = draft === null ? -1 : draft.indexOf("\u0000");
  const draftPath =
    draft !== null && draftSeparator >= 0
      ? draft.slice(0, draftSeparator)
      : null;
  const commitStatus =
    model.kind === "commits" ? selectCommitPaneStatus(commits) : undefined;
  const emptyNotice = selectEmptyNotice(model, selection);

  return (
    <ReviewFindingsContext value={commitMode ? EMPTY_FINDINGS : outerFindings}>
      <DiffCommentsContext value={commentsValue}>
        <div className="flex h-full min-h-0 flex-col">
          <DiffStrip
            pr={pr}
            stats={commitMode ? commitStats : undefined}
            selection={selection}
            showComments={showDiffComments}
            onToggleComments={toggleDiffComments}
            stripComments={stripCodeComments}
            onToggleStripComments={toggleStripCodeComments}
            hideCosmetic={hideCosmetic}
            openRequest={openFilesRequest}
            onToggleHideCosmetic={() => setShowCosmetic(hideCosmetic)}
            mode={model.kind}
            pager={model.pager}
            renderFilesPopover={(close) => (
              <DiffFilesPopover
                files={files}
                matched={matched}
                selection={selection}
                filter={filter}
                filterInputRef={filterInputRef}
                activeKey={activeKey}
                focusMode={focusMode}
                hasSemantic={hasSemantic}
                showSemanticRail={showSemanticRail}
                hasPath={hasPath}
                hasCommits={hasCommits}
                pathMode={pathMode}
                commitMode={commitMode}
                steps={pathView.steps}
                activeStepID={pathView.activeStep?.id}
                commits={commitList}
                commitsTruncated={commits?.truncated ?? false}
                commitsLoading={commits?.commitsLoading ?? false}
                commitsError={commits?.commitsError ?? null}
                activeCommitSHA={activeSHA}
                onFilterChange={setFilter}
                onSelectFile={selectFile}
                onSelectStep={setActiveStepID}
                onSelectCommit={selectCommit}
                onToggleFocusMode={toggleFocusMode}
                onTogglePathMode={toggleStepsMode}
                onToggleCommitMode={toggleCommitsMode}
                onRetryCommits={commits?.retryCommits ?? NOOP_SELECT}
                onToggleSemanticRail={toggleSemanticRail}
                onClearFileKinds={clearFileKinds}
                onClose={close}
              />
            )}
          />

          <div className="flex min-h-0 flex-1">
            <div
              ref={paneRef}
              onScroll={handleScroll}
              onWheel={releaseScrollLock}
              onTouchStart={releaseScrollLock}
              onPointerDown={releaseScrollLock}
              className={cx(
                "min-w-0 flex-1 overflow-y-auto",
                scrollEdgeClass(scrollEdges),
              )}
            >
              {commitStatus ? (
                <CommitPaneNotice
                  status={commitStatus}
                  onRetryCommits={commits?.retryCommits ?? NOOP_SELECT}
                  onRetryDiff={commits?.retryDiff ?? NOOP_SELECT}
                />
              ) : emptyNotice ? (
                <DiffEmptyNotice
                  kind={emptyNotice}
                  onClearFileKinds={clearFileKinds}
                  onShowCosmetic={() => setShowCosmetic(true)}
                  onShowLowFocus={toggleLowPriority}
                />
              ) : null}

              {paneEntries.map((entry) => {
                const hunks = pathMode
                  ? (entry as PathFileEntry).hunks
                  : undefined;
                return (
                  <DiffFileSection
                    key={entry.key}
                    file={entry.file}
                    fileKey={entry.key}
                    hunks={hunks}
                    open={expanded.has(entry.key)}
                    onToggle={toggleFile}
                    onSectionRef={onSectionRef}
                    draft={draftPath === entry.file.path ? draft : null}
                    onDraftChange={setDraft}
                    mount={
                      !canLazyMount() ||
                      mounted.has(entry.key) ||
                      entry.key === activeKey ||
                      draftPath === entry.file.path
                    }
                    onBodySettled={onBodySettled}
                    flash={
                      flash !== null && flash.key === entry.key
                        ? flash.label
                        : null
                    }
                  />
                );
              })}
            </div>

            {visibleSemantic && showSemanticRail ? (
              <SemanticRail
                paneRef={paneRef}
                files={paneEntries}
                expanded={expanded}
                singleFile={!pathMode && !commitMode && focusMode}
                layoutKey={railLayoutKey}
                onJump={selectHunk}
              />
            ) : null}
          </div>
        </div>
      </DiffCommentsContext>
    </ReviewFindingsContext>
  );
}
