import type { PR } from "../../../lib/types";

/** Only your own open PR can be drafted, merged or closed from Triage. */
export function canManagePR(pr: {
  state: string;
  author: string;
  viewerLogin?: string;
}): boolean {
  return (
    pr.state === "open" &&
    pr.viewerLogin !== undefined &&
    pr.viewerLogin.toLowerCase() === pr.author.toLowerCase()
  );
}

export type MergeBlocker =
  "disabled" | "draft" | "conflict" | "blocked" | "unknown" | null;

/** Why the merge control is unavailable, or null when GitHub should decide. */
export function mergeBlocker(pr: {
  isDraft: boolean;
  mergeable?: PR["mergeable"];
  mergeStateStatus?: string;
  squashMergeAllowed?: boolean;
}): MergeBlocker {
  if (pr.squashMergeAllowed === false) return "disabled";
  if (pr.isDraft) return "draft";
  if (pr.mergeable === "conflicting") return "conflict";
  if (pr.mergeable !== "mergeable") return "unknown";
  if (pr.mergeStateStatus === "blocked" || pr.mergeStateStatus === "dirty") {
    return "blocked";
  }
  return null;
}
