import {
  CheckCheck,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  MessageSquareWarning,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { CheckState, ReviewState } from "../lib/types";

export type StatusStyle = { label: string; Icon: LucideIcon; tone: string };

export const CHECK: Record<CheckState, StatusStyle | null> = {
  success: {
    label: "Checks passing",
    Icon: CircleCheck,
    tone: "text-fg-muted",
  },
  failure: { label: "Checks failing", Icon: CircleX, tone: "text-danger" },
  error: { label: "Checks error", Icon: TriangleAlert, tone: "text-danger" },
  pending: { label: "Checks pending", Icon: Clock, tone: "text-fg-muted" },
  expected: {
    label: "Checks expected",
    Icon: CircleDashed,
    tone: "text-fg-faint",
  },
  none: null,
};

export const REVIEW: Record<ReviewState, StatusStyle | null> = {
  approved: { label: "Approved", Icon: CheckCheck, tone: "text-accent" },
  changes_requested: {
    label: "Changes requested",
    Icon: MessageSquareWarning,
    tone: "text-danger",
  },
  review_required: {
    label: "Review required",
    Icon: CircleDashed,
    tone: "text-fg-faint",
  },
  none: null,
};

export function checkStatusLabel(state: CheckState): string | undefined {
  return CHECK[state]?.label;
}

export function reviewStatusLabel(state: ReviewState): string | undefined {
  return REVIEW[state]?.label;
}
