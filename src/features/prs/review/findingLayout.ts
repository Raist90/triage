import type { ReviewSeverity } from "../../../lib/types";

export const MAX_FINDING_CARDS = 3;

export const severityDots: Record<ReviewSeverity, string> = {
  blocking: "bg-danger",
  warning: "bg-syn-number",
  nitpick: "bg-syn-type",
  praise: "bg-accent",
};
