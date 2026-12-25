import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cx } from "../../../lib/cx";
import type {
  DiffFile,
  PR,
  Walkthrough,
  WalkthroughStep,
} from "../../../lib/types";
import { scrollEdgeClass, useScrollEdges } from "../../../lib/useScrollEdges";
import { useUIStore } from "../../../stores/ui";
import { DiffCommentsContext } from "./DiffCommentsContext";
import { findHunkIndex } from "./diffFile";
import { DiffFileSection } from "./DiffFileSection";
import { DiffFilesPopover } from "./DiffFilesPopover";
import {
  filterDiffEntries,
  selectDiffFiles,
  type DiffTarget,
} from "./diffSelection";
import { DiffStrip } from "./DiffStrip";
import { SemanticRail } from "./SemanticRail";
import type { DiffCommentsController } from "./useDiffComments";
import { useDiffNavigation } from "./useDiffNavigation";
import { pathEntries } from "./walkthrough";
import type { PathFileEntry } from "./walkthrough";

export type { DiffTarget } from "./diffSelection";

/**
 * Whether the environment can observe viewport proximity. When it cannot, the
 * diff falls back to mounting every open body, which is what tests and any
 * odd webview expect.
 */
const canLazyMount = typeof IntersectionObserver !== "undefined";

/**
 * One scroll: the strip, then every file as a 36px sticky header. The old file
 * rail is gone; its search, filters and walkthrough live in the Files popover.
 */
export function DiffView({
  active = true,
  toolbar,
  pr,
  files,
  semanticAvailable,
  walkthrough,
  comments,
  headSHA,
  canComment,
  viewerLogin,
  focusTarget,
  scope,
  notice,
  refreshing,
}: {
  active?: boolean;
  toolbar?: HTMLDivElement | null;
  pr: PR;
  files: DiffFile[];
  semanticAvailable: boolean;
  walkthrough?: Walkthrough;
  comments: DiffCommentsController;
  headSHA: string;
  canComment: boolean;
  viewerLogin?: string;
  /** Open this file and hunk once. The token re-triggers the same target. */
  focusTarget?: DiffTarget;
  scope?: ReactNode;
  notice?: ReactNode;
  refreshing?: ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // Bodies mounted once and kept: unmounting would lose an open comment
  // composer and force a re-measure of every section below it.
  const [mounted, setMounted] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const bodyObserver = useRef<IntersectionObserver | null>(null);
  // Sections currently inside the observer's margin. A mode change resets the
  // mounted set to this, so re-expanding after a full read mounts what is on
  // screen instead of every body the user ever scrolled past.
  const nearSections = useRef<ReadonlySet<string>>(new Set<string>());
  const [hideCosmetic, setHideCosmetic] = useState(true);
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

  // A jump can reveal one excluded file until the user next changes filters.
  const [exception, setException] = useState<{
    hiddenKinds: typeof hiddenKinds;
    hideCosmetic: boolean;
    hideLowPriority: boolean;
  } | null>(null);
  if (
    exception &&
    (exception.hiddenKinds !== hiddenKinds ||
      exception.hideCosmetic !== hideCosmetic ||
      exception.hideLowPriority !== hideLowPriority)
  )
    setException(null);
  const focusTargetFile = focusTarget
    ? files.find(
        (file) =>
          file.path === focusTarget.path || file.oldPath === focusTarget.path,
      )
    : undefined;
  const reveal = exception ? focusTargetFile : undefined;
  // Filters and the priority sort are pure but O(files); a selection render
  // must not recompute them.
  const selection = useMemo(
    () =>
      selectDiffFiles(files, {
        hiddenKinds,
        hideCosmetic,
        hideLowPriority,
        sort: diffSort,
        reveal,
      }),
    [files, hiddenKinds, hideCosmetic, hideLowPriority, diffSort, reveal],
  );
  const { kindFiltered, visible } = selection;

  // Search narrows the popover list and the keyboard walk, never the pane:
  // typing must not close the patch being reviewed.
  const matched = useMemo(
    () => filterDiffEntries(visible, filter),
    [visible, filter],
  );

  const [activeStepID, setActiveStepID] = useState<string | null>(null);
  // Last finding click whose step switch was applied. The token re-arms it.
  const [appliedFocusToken, setAppliedFocusToken] = useState<number | null>(
    null,
  );
  const activeStep =
    walkthrough?.steps.find((step) => step.id === activeStepID) ??
    walkthrough?.steps[0];
  const pathFiles = useMemo(
    () => pathEntries(files, activeStep),
    [files, activeStep],
  );
  const hasPath = (walkthrough?.steps.length ?? 0) > 0;
  const pathMode = diffMode === "path" && hasPath;
  const paneEntries = pathMode ? pathFiles : visible;
  const navEntries = pathMode ? pathFiles : matched;
  const navSignature = pathMode
    ? `${activeStep?.id ?? ""}\u0000${pathFiles.map((entry) => entry.key).join("\u0000")}`
    : matched.map((entry) => entry.key).join("\u0000");
  const navFirstKey = navEntries[0]?.key ?? null;
  const stepNavigation = pathMode
    ? {
        ids: walkthrough?.steps.map((step) => step.id) ?? [],
        activeID: activeStep?.id ?? null,
        onSelect: setActiveStepID,
      }
    : undefined;
  const stepIndex = activeStep
    ? (walkthrough?.steps.indexOf(activeStep) ?? -1)
    : -1;
  const selectStepAt = (index: number) => {
    const step = walkthrough?.steps[index];
    if (step) setActiveStepID(step.id);
  };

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
    active,
    visible: navEntries,
    visibleSignature: navSignature,
    firstVisibleKey: navFirstKey,
    focusModeApplies: !pathMode,
    focusMode,
    openFilter: openFiles,
    stepNavigation,
    focusTarget,
  });

  // A finding in the review bar can cite a file another step owns, and one
  // path can span two steps with different hunks (a move group, then the rest
  // of the file's changes). Follow the step that owns the finding's hunk once
  // per click: matching only the path can select a step whose body does not
  // render that hunk, so the jump lands with no thread on screen.
  const focusToken = focusTarget?.token;
  const focusPath = focusTarget?.path;
  const focusHunkIndex =
    focusTargetFile !== undefined
      ? findHunkIndex(focusTargetFile, focusTarget?.line)
      : undefined;
  const stepOwnsFocus = (step: WalkthroughStep) =>
    step.files.some((reference) => {
      const ownsPath =
        focusTargetFile !== undefined
          ? reference.path === focusTargetFile.path ||
            reference.path === focusTargetFile.oldPath
          : reference.path === focusPath;
      if (!ownsPath) return false;
      return (
        focusHunkIndex === undefined || reference.hunks.includes(focusHunkIndex)
      );
    });

  if (
    active &&
    focusToken !== undefined &&
    focusPath !== undefined &&
    focusToken !== appliedFocusToken
  ) {
    setAppliedFocusToken(focusToken);
    setException({ hiddenKinds, hideCosmetic, hideLowPriority });
    if (
      filter &&
      focusTargetFile &&
      !matched.some((e) => e.file === focusTargetFile)
    )
      setFilter("");

    if (pathMode && activeStep !== undefined && !stepOwnsFocus(activeStep)) {
      const owner = walkthrough?.steps.find(stepOwnsFocus);
      if (owner) setActiveStepID(owner.id);
    }
  }

  // A step is a commit, so opening it always shows its files together. Focus
  // mode is a file-list policy and does not apply here; the user can still
  // collapse individual files afterwards.
  const lastStep = useRef<PathFileEntry[] | null>(null);
  const stepID = activeStep?.id;
  useEffect(() => {
    if (!pathMode) {
      lastStep.current = null;
      return;
    }
    if (!active || lastStep.current === pathFiles) return;
    lastStep.current = pathFiles;
    expandFiles(pathFiles.map((entry) => entry.key));
    if (paneRef.current) paneRef.current.scrollTop = 0;
  }, [active, pathMode, stepID, pathFiles, expandFiles, paneRef]);

  const scrollEdges = useScrollEdges(paneRef, active);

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
      semanticAvailable &&
      files.some((file) => (file.semantic?.length ?? 0) > 0),
    [semanticAvailable, files],
  );
  const visibleSemantic = useMemo(
    () =>
      hasSemantic &&
      paneEntries.some(({ file }) => (file.semantic?.length ?? 0) > 0),
    [hasSemantic, paneEntries],
  );

  const commentsValue = useMemo(
    () => ({
      comments,
      headSHA,
      canComment,
      viewerLogin,
      showComments: showDiffComments,
    }),
    [comments, headSHA, canComment, viewerLogin, showDiffComments],
  );

  // Mount a body shortly before it reaches the viewport. Expanding every file
  // at once then costs a few mounts, not the whole PR.
  useEffect(() => {
    const pane = paneRef.current;
    if (!active || !pane || !canLazyMount) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const near = new Set(nearSections.current);
        const entered: string[] = [];
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.diffFile;
          if (key === undefined) continue;
          if (entry.isIntersecting) {
            near.add(key);
            entered.push(key);
          } else {
            near.delete(key);
          }
        }
        nearSections.current = near;
        if (entered.length === 0) return;
        setMounted((current) => {
          let next: Set<string> | null = null;
          for (const key of entered) {
            if (current.has(key)) continue;
            next ??= new Set(current);
            next.add(key);
          }
          return next ?? current;
        });
      },
      { root: pane, rootMargin: "800px 0px" },
    );
    bodyObserver.current = observer;
    for (const element of sectionRefs.current.values()) {
      observer.observe(element);
    }
    return () => {
      observer.disconnect();
      bodyObserver.current = null;
    };
  }, [active, paneRef, sectionRefs]);

  // Stable registration so a memoized section owns its own ref callback.
  // Must be referentially stable: a fresh closure here would invalidate every
  // memoized section and re-render the whole diff on each selection change.
  const onSectionRef = useCallback(
    (key: string, element: HTMLElement | null) => {
      const previous = sectionRefs.current.get(key);
      if (previous !== undefined && previous !== element) {
        bodyObserver.current?.unobserve(previous);
      }
      if (element) {
        sectionRefs.current.set(key, element);
        bodyObserver.current?.observe(element);
      } else {
        sectionRefs.current.delete(key);
      }
    },
    [sectionRefs],
  );

  // Mounted bodies stay mounted while scrolling so their state survives, but a
  // mode change must not remount a body the user scrolled past ten screens ago.
  const resetMounts = useCallback(() => {
    setMounted(new Set(nearSections.current));
  }, []);

  // A placeholder is a floor, not the exact height: comment threads, finding
  // patches and open semantic rows add rows. When such a body mounts above the
  // viewport, shift the scroll by the difference so the visible rows stay put.
  const onBodySettled = useCallback(
    (key: string, delta: number) => {
      const pane = paneRef.current;
      const section = sectionRefs.current.get(key);
      if (!pane || !section) return;
      const paneTop = pane.getBoundingClientRect().top;
      if (section.getBoundingClientRect().top < paneTop) {
        pane.scrollTop += delta;
      }
    },
    [paneRef, sectionRefs],
  );

  // Only the section that owns the open composer needs the draft key. The key
  // is `${path}\u0000${side}\u0000${line}`.
  const draftSeparator = draft === null ? -1 : draft.indexOf("\u0000");
  const draftPath =
    draft !== null && draftSeparator >= 0
      ? draft.slice(0, draftSeparator)
      : null;

  const strip = (
    <DiffStrip
      scope={scope}
      refreshing={refreshing}
      pr={pr}
      selection={selection}
      openRequest={openFilesRequest}
      stepPager={
        pathMode && activeStep && stepIndex >= 0
          ? {
              index: stepIndex,
              count: walkthrough?.steps.length ?? 0,
              title: activeStep.title,
              onPrevious: () => selectStepAt(stepIndex - 1),
              onNext: () => selectStepAt(stepIndex + 1),
            }
          : undefined
      }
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
          pathMode={pathMode}
          steps={walkthrough?.steps ?? []}
          activeStepID={activeStep?.id}
          showComments={showDiffComments}
          stripComments={stripCodeComments}
          hideCosmetic={hideCosmetic}
          onFilterChange={setFilter}
          onSelectFile={selectFile}
          onSelectStep={setActiveStepID}
          onToggleFocusMode={() => {
            resetMounts();
            setFocusMode((current) => !current);
          }}
          onTogglePathMode={() => {
            resetMounts();
            // The search string is shared, but a file query must not
            // silently filter walkthrough steps (or vice versa).
            setFilter("");
            if (pathMode) {
              setDiffMode("files");
              return;
            }
            // Steps are reviewed one commit at a time, so selecting them
            // also turns on the single-file mode and locks it.
            setDiffMode("path");
            setFocusMode(true);
          }}
          onToggleSemanticRail={toggleSemanticRail}
          onToggleComments={toggleDiffComments}
          onToggleStripComments={toggleStripCodeComments}
          onToggleHideCosmetic={() => setHideCosmetic(!hideCosmetic)}
          onClearFileKinds={clearFileKinds}
          onClose={close}
        />
      )}
    />
  );
  return (
    <DiffCommentsContext value={commentsValue}>
      <div className="flex h-full min-h-0 flex-col">
        {active &&
          (toolbar
            ? createPortal(strip, toolbar)
            : toolbar === undefined
              ? strip
              : null)}
        {notice}
        <div className="flex min-h-0 flex-1">
          <div
            ref={paneRef}
            onScroll={active ? handleScroll : undefined}
            onWheel={releaseScrollLock}
            onTouchStart={releaseScrollLock}
            onPointerDown={releaseScrollLock}
            className={cx(
              "min-w-0 flex-1 overflow-y-auto",
              scrollEdgeClass(scrollEdges),
            )}
          >
            {paneEntries.length === 0 ? (
              pathMode ? (
                <p className="border-b border-line p-3 text-meta text-fg-faint">
                  This step has no renderable hunks.
                </p>
              ) : kindFiltered.length === 0 ? (
                <p className="border-b border-line p-3 text-meta text-fg-faint">
                  All files are hidden by filters.{" "}
                  <button
                    type="button"
                    onClick={clearFileKinds}
                    className="text-fg-muted underline decoration-line-strong underline-offset-2 transition-colors hover:text-fg"
                  >
                    Clear filters
                  </button>
                </p>
              ) : (
                <p className="border-b border-line p-3 text-meta text-fg-faint">
                  All files are cosmetic-only.{" "}
                  <button
                    type="button"
                    onClick={() => setHideCosmetic(false)}
                    className="text-fg-muted underline decoration-line-strong underline-offset-2 transition-colors hover:text-fg"
                  >
                    Show them
                  </button>
                </p>
              )
            ) : null}

            <div className="flex flex-col gap-3 px-(--detail-inset) pt-3.5 pb-5">
              {paneEntries.map((entry) => {
                const hunks = pathMode
                  ? (entry as PathFileEntry).hunks
                  : undefined;
                return (
                  <DiffFileSection
                    active={active}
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
                      !canLazyMount ||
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
          </div>

          {active && visibleSemantic && showSemanticRail ? (
            <SemanticRail
              paneRef={paneRef}
              files={paneEntries}
              expanded={expanded}
              singleFile={!pathMode && focusMode}
              layoutKey={railLayoutKey}
              onJump={selectHunk}
            />
          ) : null}
        </div>
      </div>
    </DiffCommentsContext>
  );
}
