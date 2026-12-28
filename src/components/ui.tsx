import type { ComponentProps, ReactNode } from "react";
import { cx } from "../lib/cx";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "ghost" | "outline" | "primary" | "danger";
};

const BUTTON_VARIANT: Record<NonNullable<ButtonProps["variant"]>, string> = {
  ghost: "text-fg-muted hover:bg-surface hover:text-fg",
  outline:
    "tactile border border-line-strong bg-raised text-fg-body hover:border-fg-faint hover:text-fg",
  primary: "tactile bg-accent font-semibold text-canvas hover:bg-accent/90",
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
        "inline-flex h-7 shrink-0 items-center gap-2 rounded-sm px-2 text-meta whitespace-nowrap enabled:active:brightness-90 disabled:cursor-not-allowed disabled:opacity-50 motion-safe:transition-colors motion-safe:duration-100",
        BUTTON_VARIANT[variant],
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

/** 28px square icon control. Pressed utilities use a neutral fill. */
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
        active && "bg-line text-fg",
        className,
      )}
      {...props}
    />
  );
}

export function MicroLabel({
  children,
  className,
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <span
      id={id}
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
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-line-strong bg-raised px-1.5 font-mono text-micro text-fg-body tactile">
      {children}
    </kbd>
  );
}

type ChipProps = ComponentProps<"button"> & {
  active?: boolean;
};

/** 24px filter or view chip: outline when idle, flat surface when active. */
export function Chip({
  active = false,
  className,
  type = "button",
  ...props
}: ChipProps) {
  return (
    <button
      type={type}
      className={cx(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border px-2 text-meta whitespace-nowrap enabled:active:brightness-90 disabled:cursor-not-allowed disabled:opacity-45 motion-safe:transition-colors motion-safe:duration-100",
        active
          ? "border-line-strong bg-surface text-fg"
          : "border-line text-fg-faint hover:border-line-strong hover:text-fg",
        className,
      )}
      {...props}
    />
  );
}
