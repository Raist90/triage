import type { ComponentProps, ReactNode } from "react";
import { cx } from "../lib/cx";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "ghost" | "outline" | "primary" | "danger";
};

const BUTTON_VARIANT: Record<NonNullable<ButtonProps["variant"]>, string> = {
  ghost: "text-fg-muted hover:bg-surface hover:text-fg",
  outline:
    "border border-line text-fg-muted hover:border-line-strong hover:text-fg",
  primary: "bg-accent font-medium text-canvas hover:bg-accent/90",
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
        "inline-flex h-7 shrink-0 items-center gap-2 rounded-sm px-2 text-meta whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50",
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

type DenseButtonProps = ComponentProps<"button">;

/** 16px dense row control for inline metadata indicators. */
export function DenseButton({
  className,
  type = "button",
  ...props
}: DenseButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        "inline-flex h-4 shrink-0 cursor-pointer items-center gap-1 rounded-sm text-micro text-fg-muted transition-colors hover:text-fg disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type RowButtonProps = ComponentProps<"button"> & {
  selected?: boolean;
};

/** Full-width row button for popover lists and menus. */
export function RowButton({
  selected = false,
  className,
  type = "button",
  ...props
}: RowButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        "flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-ui transition-colors",
        selected ? "bg-accent/10 text-accent" : "text-fg-body hover:bg-surface",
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
    <kbd className="rounded-sm border border-line bg-surface px-1 font-mono text-micro text-fg-faint">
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
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border px-2 text-meta whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45",
        active
          ? "border-line-strong bg-surface text-fg"
          : "border-line text-fg-faint hover:border-line-strong hover:text-fg",
        className,
      )}
      {...props}
    />
  );
}
