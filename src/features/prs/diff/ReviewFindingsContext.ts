import { createContext, useContext } from "react";
import type {
  ActionArtifact,
  InlineComment,
  ReviewDocument,
} from "../../../lib/types";
import type { FindingDismissalController } from "../detail/useFindingDismissal";

/**
 * The review artifact, provided above `DiffView` so every hunk can render the
 * findings that land on its lines without threading the document through the
 * file tree. `review` is undefined while the artifact is stale: a finding from
 * an older head must not anchor silently. Comments and the dismissal
 * controller let a finding thread disable Dismiss for a live comment and call
 * the user-only PATCH.
 */
export type ReviewFindingsValue = {
  review?: ReviewDocument;
  artifact?: ActionArtifact;
  stale: boolean;
  comments?: InlineComment[];
  dismissal?: FindingDismissalController;
};

const EMPTY: ReviewFindingsValue = {
  stale: false,
};

/** Safe outside a review: DiffView standalone (tests) renders no threads. */
export const ReviewFindingsContext = createContext<ReviewFindingsValue>(EMPTY);

export function useReviewFindings(): ReviewFindingsValue {
  return useContext(ReviewFindingsContext);
}
