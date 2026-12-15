import type { DiffFile, PRCommit } from "../../../lib/types";
import { fileKey } from "./diffFile";
import type { DiffFileEntry } from "./diffSelection";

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
