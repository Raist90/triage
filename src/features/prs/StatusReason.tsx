import {
  ArrowUpRight,
  Check,
  CircleAlert,
  CircleX,
  Eye,
  GitBranch,
  LoaderCircle,
  MessageSquareWarning,
  ShieldAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { cx } from "../../lib/cx";
import type { PRReason, PRReasonKey, PRReasonTone } from "./deck";

const ICONS: Record<PRReasonKey, LucideIcon | null> = {
  "checks-failing": CircleX,
  "merge-conflict": TriangleAlert,
  "changes-requested": MessageSquareWarning,
  "blocking-findings": MessageSquareWarning,
  "unsafe-verdict": ShieldAlert,
  "checks-running": LoaderCircle,
  "review-pending": Eye,
  "new-push": ArrowUpRight,
  "target-changed": GitBranch,
  ready: Check,
  approved: Check,
  waiting: CircleAlert,
  none: null,
};

const TONES: Record<PRReasonTone, string> = {
  danger: "text-danger",
  warn: "text-fg-muted",
  accent: "text-accent",
  muted: "text-fg-faint",
};

/** Icon plus reason text from one structured reason; empty reasons render nothing. */
export function StatusReason({ reason }: { reason: PRReason }) {
  if (!reason.text) return null;
  const Icon = ICONS[reason.key];
  return (
    <span
      title={reason.text}
      className={cx(
        "flex min-w-0 flex-1 items-center gap-1",
        TONES[reason.tone],
      )}
    >
      {Icon ? <Icon className="size-3 shrink-0" aria-hidden /> : null}
      <span className="min-w-0 truncate">{reason.text}</span>
    </span>
  );
}
