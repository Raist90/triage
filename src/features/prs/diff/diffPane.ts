import type {
  DiffFile,
  Walkthrough,
  WalkthroughStep,
} from "../../../lib/types";
import type { DiffMode } from "../../../stores/ui";
import type { CommitView } from "./commits";
import type { DiffFileEntry, DiffSelection } from "./diffSelection";
import { pathEntries, type PathFileEntry } from "./walkthrough";

export type StepNavigation = {
  ids: string[];
  activeID: string | null;
  onSelect: (id: string) => void;
};

export type DiffPager = {
  kind: "steps" | "commits";
  index: number;
  count: number;
  title: string;
  sha?: string;
  onPrevious: () => void;
  onNext: () => void;
};

export type PathView = {
  entries: PathFileEntry[];
  activeStep?: WalkthroughStep;
  activeIndex: number;
  steps: WalkthroughStep[];
};

/** Resolves the active walkthrough step and the files it owns. */
export function selectPathView(
  files: DiffFile[],
  walkthrough: Walkthrough | undefined,
  activeStepID: string | null,
): PathView {
  const steps = walkthrough?.steps ?? [];
  const activeStep = steps.find((step) => step.id === activeStepID) ?? steps[0];
  return {
    entries: pathEntries(files, activeStep),
    activeStep,
    activeIndex: activeStep ? steps.indexOf(activeStep) : -1,
    steps,
  };
}

export type DiffPaneInput = {
  diffMode: DiffMode;
  commitCount: number;
  visible: DiffFileEntry[];
  matched: DiffFileEntry[];
  pathView: PathView;
  onSelectStep: (stepID: string) => void;
  commitView?: CommitView;
  onSelectCommit: (sha: string) => void;
};

export type DiffPaneModel =
  | {
      kind: "files";
      entries: DiffFileEntry[];
      navEntries: DiffFileEntry[];
      signature: string;
      focusModeApplies: true;
      stepNavigation?: undefined;
      pager?: undefined;
      activeStep?: undefined;
    }
  | {
      kind: "steps";
      entries: PathFileEntry[];
      navEntries: PathFileEntry[];
      signature: string;
      focusModeApplies: false;
      stepNavigation: StepNavigation;
      pager?: DiffPager;
      activeStep?: WalkthroughStep;
    }
  | {
      kind: "commits";
      entries: DiffFileEntry[];
      navEntries: DiffFileEntry[];
      signature: string;
      focusModeApplies: false;
      stepNavigation: StepNavigation;
      pager?: DiffPager;
      activeStep?: undefined;
    };

/**
 * Picks the active diff mode and derives the pane entries, keyboard
 * navigation and strip pager for it. Grouped modes are only active when their
 * data exists; otherwise the pane falls back to the filtered file list.
 */
export function selectDiffPane({
  diffMode,
  commitCount,
  visible,
  matched,
  pathView,
  onSelectStep,
  commitView,
  onSelectCommit,
}: DiffPaneInput): DiffPaneModel {
  if (diffMode === "commits" && commitCount > 0 && commitView !== undefined) {
    return {
      kind: "commits",
      entries: commitView.entries,
      navEntries: commitView.entries,
      signature: commitView.signature,
      focusModeApplies: false,
      stepNavigation: {
        ids: commitView.ids,
        activeID: commitView.activeCommit?.sha ?? null,
        onSelect: onSelectCommit,
      },
      pager: commitPager(commitView, onSelectCommit),
    };
  }

  if (diffMode === "path" && pathView.steps.length > 0) {
    return {
      kind: "steps",
      entries: pathView.entries,
      navEntries: pathView.entries,
      signature: `${pathView.activeStep?.id ?? ""}\u0000${pathView.entries
        .map((entry) => entry.key)
        .join("\u0000")}`,
      focusModeApplies: false,
      stepNavigation: {
        ids: pathView.steps.map((step) => step.id),
        activeID: pathView.activeStep?.id ?? null,
        onSelect: onSelectStep,
      },
      pager: stepPager(pathView, onSelectStep),
      activeStep: pathView.activeStep,
    };
  }

  return {
    kind: "files",
    entries: visible,
    navEntries: matched,
    signature: matched.map((entry) => entry.key).join("\u0000"),
    focusModeApplies: true,
  };
}

export type EmptyNotice = "no-hunks" | "filters" | "cosmetic" | "low-focus";

/**
 * Picks the placeholder for an empty pane. Commits mode renders its own
 * loading and error states instead.
 */
export function selectEmptyNotice(
  model: DiffPaneModel,
  selection: Pick<DiffSelection, "kindFiltered" | "lowCount">,
): EmptyNotice | null {
  if (model.kind === "commits") return null;
  if (model.entries.length > 0) return null;
  if (model.kind === "steps") return "no-hunks";
  if (selection.kindFiltered.length === 0) return "filters";
  if (selection.lowCount > 0) return "low-focus";
  return "cosmetic";
}

function stepPager(
  view: PathView,
  onSelect: (stepID: string) => void,
): DiffPager | undefined {
  const active = view.activeStep;
  if (!active || view.activeIndex < 0) return undefined;
  const previous = view.steps[view.activeIndex - 1];
  const next = view.steps[view.activeIndex + 1];
  return {
    kind: "steps",
    index: view.activeIndex,
    count: view.steps.length,
    title: active.title,
    onPrevious: () => {
      if (previous) onSelect(previous.id);
    },
    onNext: () => {
      if (next) onSelect(next.id);
    },
  };
}

function commitPager(
  view: CommitView,
  onSelect: (sha: string) => void,
): DiffPager | undefined {
  const active = view.activeCommit;
  if (!active || view.activeIndex < 0) return undefined;
  const previous = view.ids[view.activeIndex - 1];
  const next = view.ids[view.activeIndex + 1];
  return {
    kind: "commits",
    index: view.activeIndex,
    count: view.total,
    title: active.title,
    sha: active.sha,
    onPrevious: () => {
      if (previous !== undefined) onSelect(previous);
    },
    onNext: () => {
      if (next !== undefined) onSelect(next);
    },
  };
}
