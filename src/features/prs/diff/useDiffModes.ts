import { useCallback } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { DiffMode } from "../../../stores/ui";
import type { DiffFileEntry } from "./diffSelection";

type DiffModeToggleOptions = {
  kind: "files" | "steps" | "commits";
  focusMode: boolean;
  visible: DiffFileEntry[];
  setDiffMode: (mode: DiffMode) => void;
  setFilter: (filter: string) => void;
  setFocusMode: Dispatch<SetStateAction<boolean>>;
  expandFiles: (keys: string[]) => void;
  resetMounts: () => void;
};

/**
 * Mode switches own the shared-search reset and the expansion policy: grouped
 * modes open their files as a unit, while Files mode respects one-at-a-time
 * focus. Entering a grouped mode defers its mount reset to that mode's effect,
 * after it expands its files, so a pre-expansion layout cannot seed collapsed
 * headers as mounted.
 */
export function useDiffModeToggles({
  kind,
  focusMode,
  visible,
  setDiffMode,
  setFilter,
  setFocusMode,
  expandFiles,
  resetMounts,
}: DiffModeToggleOptions) {
  const showFiles = useCallback(
    (keys: string[]) => {
      resetMounts();
      setDiffMode("files");
      expandFiles(keys);
    },
    [resetMounts, setDiffMode, expandFiles],
  );

  const leaveGrouped = useCallback(
    () =>
      showFiles(
        focusMode
          ? visible[0]
            ? [visible[0].key]
            : []
          : visible.map((entry) => entry.key),
      ),
    [focusMode, visible, showFiles],
  );

  const toggleFocusMode = useCallback(() => {
    if (kind !== "files") {
      // One at a time is a Files mode: selecting it deselects Steps or Commits
      // and opens only the first visible file.
      setFilter("");
      setDiffMode("files");
      setFocusMode(true);
      resetMounts();
      expandFiles(visible[0] ? [visible[0].key] : []);
      return;
    }
    setFocusMode((current) => !current);
  }, [
    kind,
    visible,
    setFilter,
    setDiffMode,
    setFocusMode,
    resetMounts,
    expandFiles,
  ]);

  const toggleStepsMode = useCallback(() => {
    // The search string is shared, but a file query must not silently filter
    // walkthrough steps (or vice versa).
    setFilter("");
    if (kind === "steps") {
      leaveGrouped();
      return;
    }
    setDiffMode("path");
  }, [kind, setFilter, leaveGrouped, setDiffMode]);

  const toggleCommitsMode = useCallback(() => {
    setFilter("");
    if (kind === "commits") {
      leaveGrouped();
      return;
    }
    setDiffMode("commits");
  }, [kind, setFilter, leaveGrouped, setDiffMode]);

  return { toggleFocusMode, toggleStepsMode, toggleCommitsMode };
}
