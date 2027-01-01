import { cx } from "../../lib/cx";
import type { PRStatus } from "./prStatus";

const TAGS: Record<
  Exclude<PRStatus, "open">,
  { label: string; color: string }
> = {
  merging: { label: "Merging…", color: "bg-raised text-fg-muted" },
  closing: { label: "Closing…", color: "bg-raised text-fg-muted" },
  merged: { label: "Merged", color: "bg-merged/10 text-merged" },
  closed: { label: "Closed", color: "bg-danger/10 text-danger" },
  draft: { label: "Draft", color: "bg-raised text-fg-faint" },
  updated: { label: "Updated", color: "bg-accent/10 text-fg" },
};

export function PRStateTag({ status }: { status: PRStatus }) {
  if (status === "open") return null;
  const { label, color } = TAGS[status];
  return (
    <span
      role="status"
      className={cx(
        "shrink-0 rounded-sm px-1.75 py-0.5 align-middle text-micro font-normal tracking-[0.06em] uppercase",
        color,
      )}
    >
      {label}
    </span>
  );
}
