import { ShieldAlert } from "lucide-react";
import type { ReviewCategory } from "../../../lib/types";
import { cx } from "../../../lib/cx";

/**
 * Quiet category tag shared by the review history and finding threads. Security
 * uses stronger neutral text and a shield icon; no extra hue.
 */
export function FindingCategoryTag({
  category,
  variant,
}: {
  category: ReviewCategory;
  variant: "index" | "thread";
}) {
  const security = category === "security";
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1 text-micro",
        variant === "index"
          ? security
            ? "text-fg-body"
            : "text-fg-muted"
          : cx(
              "h-4.5 rounded-sm border px-1 font-mono",
              security
                ? "border-line-strong text-fg"
                : "border-line text-fg-muted",
            ),
      )}
    >
      {security ? <ShieldAlert className="size-3" aria-hidden /> : null}
      {category}
    </span>
  );
}
