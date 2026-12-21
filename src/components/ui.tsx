import type { ComponentProps, ReactNode } from "react";
import { cx } from "../lib/cx";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "ghost" | "outline" | "primary" | "danger";
};

const BUTTON_VARIANT: Record<NonNullable<ButtonProps["variant"]>, string> = {
  ghost: "text-fg-muted hover:bg-surface hover:text-fg",
  outline:
    "border border-line text-fg-muted hover:border-line-strong hover:text-fg",
  primary: "cta font-medium text-canvas",
  danger:
    "border border-line text-danger hover:border-danger/50 hover:bg-surface",
};

/** Compact text button. Chrome is 12px; primary is the only filled control. */
export function Button({
  variant = "ghost",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        "inline-flex shrink-0 items-center gap-2 rounded-sm px-2 py-1 text-meta whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        BUTTON_VARIANT[variant],
        className,
      )}
      {...props}
    />
  );
}

/** Compact rounded status-and-toggle pill for dense row indicators. */
export function PillToggle({
  className,
  type = "button",
  ...props
}: ComponentProps<"button">) {
  return (
    <button
      type={type}
      className={cx(
        "ml-auto inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[color-mix(in_oklab,var(--color-accent)_28%,var(--color-line-strong))] bg-[color-mix(in_oklab,var(--color-accent)_9%,var(--color-surface))] px-1 font-mono text-micro whitespace-nowrap text-fg-body tabular-nums transition-colors hover:border-[color-mix(in_oklab,var(--color-accent)_55%,var(--color-line-strong))] hover:bg-[color-mix(in_oklab,var(--color-accent)_15%,var(--color-surface))]",
        className,
      )}
      {...props}
    />
  );
}

type IconButtonProps = ComponentProps<"button"> & {
  label: string;
  active?: boolean;
};

/** 28px square icon control. Active state is a 2px accent underline. */
export function IconButton({
  label,
  active = false,
  className,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      title={label}
      aria-label={label}
      aria-pressed={active || undefined}
      className={cx(
        "relative inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-fg-faint transition-colors hover:bg-surface hover:text-fg disabled:cursor-not-allowed disabled:opacity-50",
        active &&
          "text-fg after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:accent-hairline",
        className,
      )}
      {...props}
    />
  );
}

export function MicroLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "text-micro font-medium tracking-[0.08em] text-fg-faint uppercase",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-sm border border-line lit px-1 font-mono text-micro text-fg-faint">
      {children}
    </kbd>
  );
}
