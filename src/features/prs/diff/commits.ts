import type { DiffFile, PRCommit } from "../../../lib/types";
import { fileKey } from "./diffFile";
import type { DiffFileEntry } from "./diffSelection";
import type { CommitsController } from "./useCommits";

export type CommitViewInput = {
  commits: PRCommit[];
  files: DiffFile[];
  activeSHA: string | null;
};

export type CommitView = {
  entries: DiffFileEntry[];
  /** Index of the active commit, or -1 when none matches. */
  activeIndex: number;
  activeCommit?: PRCommit;
  total: number;
  ids: string[];
  /** Changes when the active commit or its file list changes. */
  signature: string;
};

/**
 * Derives everything the pane, the navigation hook and the pager need from
 * the commit controller.
 */
export function selectCommitView({
  commits,
  files,
  activeSHA,
}: CommitViewInput): CommitView {
  const entries = files.map((file, index) => ({
    file,
    index,
    key: fileKey(file, index),
  }));
  const activeIndex =
    activeSHA === null
      ? -1
      : commits.findIndex((commit) => commit.sha === activeSHA);
  return {
    entries,
    activeIndex,
    activeCommit: activeIndex >= 0 ? commits[activeIndex] : undefined,
    total: commits.length,
    ids: commits.map((commit) => commit.sha),
    signature: `${activeSHA ?? ""}\u0000${entries
      .map((entry) => entry.key)
      .join("\u0000")}`,
  };
}

export type CommitPaneStatus =
  | { kind: "list-error"; error: Error }
  | { kind: "list-loading" }
  | { kind: "diff-error"; error: Error }
  | { kind: "diff-loading" }
  | { kind: "no-changes" }
  | { kind: "no-commits" }
  | { kind: "ready" };

/**
 * Picks the one placeholder the commit pane shows, in the order the user
 * needs to know about it: list failure, list loading, diff failure, diff
 * loading, then the empty states.
 */
export function selectCommitPaneStatus(
  commits: CommitsController | undefined,
): CommitPaneStatus {
  if (!commits) return { kind: "ready" };
  if (commits.commitsError) {
    return { kind: "list-error", error: commits.commitsError };
  }
  if (commits.commitsLoading) return { kind: "list-loading" };
  if (commits.diffError) {
    return { kind: "diff-error", error: commits.diffError };
  }
  if (
    commits.diffLoading ||
    (commits.activeSHA === null && commits.commits.length > 0)
  ) {
    return { kind: "diff-loading" };
  }
  if (
    commits.activeSHA !== null &&
    commits.diff &&
    commits.diff.files.length === 0
  ) {
    return { kind: "no-changes" };
  }
  if (commits.activeSHA === null && commits.commits.length === 0) {
    return { kind: "no-commits" };
  }
  return { kind: "ready" };
}
