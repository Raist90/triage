import { useEffect, useRef, useState } from "react";
import type {
  DiffFile,
  Walkthrough,
  WalkthroughStep,
} from "../../../lib/types";
import { findHunkIndex } from "./diffFile";
import type { DiffTarget } from "./diffSelection";

type FocusTargetOptions = {
  focusTarget?: DiffTarget;
  focusTargetFile?: DiffFile;
  walkthrough?: Walkthrough;
  /** Present only when the pane renders walkthrough steps. */
  activeStep?: WalkthroughStep;
  commitMode: boolean;
  onSelectStep: (stepID: string) => void;
  onLeaveCommits: () => void;
  resetMounts: () => void;
};

/**
 * Follows a cross-tab finding or comment jump. A finding can cite a file
 * another step owns, and one path can span two steps with different hunks (a
 * move group, then the rest of the file's changes), so switch to the step that
 * owns the finding's hunk once per click: matching only the path can select a
 * step whose body does not render that hunk, so the jump lands with no thread
 * on screen. A jump always lands on the head diff, where findings and comment
 * anchors exist, so leave Commits mode before the navigation hook focuses the
 * file.
 */
export function useDiffFocusTarget({
  focusTarget,
  focusTargetFile,
  walkthrough,
  activeStep,
  commitMode,
  onSelectStep,
  onLeaveCommits,
  resetMounts,
}: FocusTargetOptions) {
  // Last finding click whose step switch was applied. The token re-arms it.
  const [appliedToken, setAppliedToken] = useState<number | null>(null);
  const lastFocusToken = useRef<number | undefined>(undefined);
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
    focusToken !== undefined &&
    focusPath !== undefined &&
    focusToken !== appliedToken
  ) {
    setAppliedToken(focusToken);
    if (activeStep !== undefined && !stepOwnsFocus(activeStep)) {
      const owner = walkthrough?.steps.find(stepOwnsFocus);
      if (owner) onSelectStep(owner.id);
    }
  }

  useEffect(() => {
    const previous = lastFocusToken.current;
    lastFocusToken.current = focusToken;
    if (!commitMode || focusToken === undefined || focusToken === previous) {
      return;
    }
    resetMounts();
    onLeaveCommits();
  }, [commitMode, focusToken, resetMounts, onLeaveCommits]);
}
