import type { LucideIcon } from "lucide-react";
import type { AriaRole, ReactNode } from "react";
import { cx } from "../lib/cx";
import { BrandMark } from "./BrandMark";
import { Kbd } from "./ui";

type StateHint = {
  keys: string[];
  label: string;
};

type StateViewProps = {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  footnote?: ReactNode;
  action?: ReactNode;
  hints?: StateHint[];
  /** Dotted plane behind the copy, for the first screen of the app. */
  dotGrid?: boolean;
  tone?: "default" | "danger";
  /** `fill` centres in the whole pane; `inline` sits in a scrolling panel. */
  layout?: "fill" | "inline";
  /** Announce the state to assistive tech when it appears asynchronously. */
  role?: AriaRole;
  className?: string;
  children?: ReactNode;
};

/** One empty/error/placeholder pattern for every pane. */
export function StateView({
  icon: Icon,
  title,
  description,
  footnote,
  action,
  hints,
  dotGrid = false,
  tone = "default",
  layout = "fill",
  role,
  className,
  children,
}: StateViewProps) {
  return (
    <div
      role={role}
      className={cx(
        "relative flex flex-col items-center justify-center gap-3 py-8 text-center",
        layout === "fill" && "h-full px-6",
        className,
      )}
    >
      {dotGrid ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 dot-grid"
        />
      ) : null}
      {dotGrid && <QueueIllustration />}
      {Icon ? (
        <Icon
          className={cx(
            "relative size-5",
            tone === "danger" ? "text-danger" : "text-fg-faint",
          )}
          aria-hidden
        />
      ) : null}
      <p
        className={cx(
          "relative font-display font-semibold tracking-[-0.02em] text-fg",
          dotGrid ? "text-title" : "text-lead",
        )}
      >
        {title}
      </p>
      {description ? (
        <p className="relative max-w-sm text-ui text-fg-muted">{description}</p>
      ) : null}
      {children ? <div className="relative">{children}</div> : null}
      {action ? <div className="relative">{action}</div> : null}
      {footnote ? (
        <p className="relative max-w-sm text-meta text-fg-faint">{footnote}</p>
      ) : null}
      {hints?.length ? (
        <div className="relative mt-2 flex flex-wrap items-center justify-center gap-5 text-meta text-fg-muted">
          {hints.map((hint) => (
            <span key={hint.label} className="flex items-center gap-2">
              {hint.keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
              {hint.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Three review paths meet at the Triage mark. */
function QueueIllustration() {
  return (
    <div
      aria-hidden
      className="queue-illustration relative mb-1 flex h-24 w-72 max-w-full items-center justify-center"
    >
      <svg
        viewBox="0 0 288 96"
        fill="none"
        className="absolute inset-0 size-full text-line-strong"
      >
        <g stroke="currentColor" strokeWidth="1.5">
          <path d="M32 20h36c20 0 18 28 40 28h72c22 0 20 28 40 28h36" />
          <path d="M12 48h264" strokeDasharray="3 5" />
          <path d="M48 76h20c20 0 18-28 40-28h72c22 0 20-28 40-28h20" />
          <g className="fill-canvas">
            <circle cx="32" cy="20" r="4" />
            <circle cx="48" cy="76" r="4" />
            <circle cx="256" cy="76" r="4" />
          </g>
          <path d="M180 48c22 0 20-28 40-28h16" className="stroke-accent/65" />
          <circle
            cx="240"
            cy="20"
            r="4"
            className="fill-canvas stroke-accent"
          />
        </g>
      </svg>
      <div className="relative flex size-16 items-center justify-center rounded-2xl border border-line-strong bg-raised tactile">
        <BrandMark className="size-10" />
      </div>
    </div>
  );
}
