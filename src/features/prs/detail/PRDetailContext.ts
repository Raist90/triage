import { createContext, useContext } from "react";
import type { PR } from "../../../lib/types";
import type { PRMutationController } from "./usePRMutations";
import type { ReviewController } from "./useReview";
import type { StackMergeBlocker } from "./useStackMergeBlocker";

/**
 * The loaded pull request and the controllers the detail pane shares. Mounted
 * only where a PR exists, so `pr` is not optional and consumers never re-check
 * it. Scoped to `PRDetailBody`, which remounts per PR, so nothing here can
 * leak from one pull request into the next.
 *
 * Deliberately not part of this value: artifact read state (`useArtifact`)
 * and the diff. Those belong to the place that reads or renders them.
 */
export type PRDetailValue = {
  pr: PR;
  mutations: PRMutationController;
  review: ReviewController;
  stackBlocker: StackMergeBlocker | null;
};

export const PRDetailContext = createContext<PRDetailValue | null>(null);

export function usePRDetail(): PRDetailValue {
  const value = useContext(PRDetailContext);
  if (value === null) {
    throw new Error("usePRDetail must be used inside <PRDetailContext>");
  }
  return value;
}
