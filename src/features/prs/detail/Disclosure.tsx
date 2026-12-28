import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cx } from "../../../lib/cx";

export function Disclosure({
  label,
  icon,
  meta,
  reading = false,
  children,
}: {
  label: string;
  icon?: ReactNode;
  meta?: ReactNode;
  reading?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <section aria-label={label}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className={cx(
            "flex w-full items-center gap-1.5 rounded-sm hover:text-fg",
            reading
              ? "mb-2.5 h-7 text-fg"
              : "h-10 px-3.5 text-ui font-medium text-fg-muted",
          )}
        >
          {icon}
          <span
            className={
              reading
                ? "font-display text-lead font-semibold tracking-[-0.02em]"
                : "font-display text-prose font-semibold"
            }
          >
            {label}
          </span>
          <ChevronDown
            aria-hidden
            className={cx(
              "size-3 shrink-0 motion-safe:transition-transform motion-safe:duration-150",
              !open && "-rotate-90",
            )}
          />
          {icon}
          <span
            className={cx(
              "ml-auto flex min-w-0 items-center gap-2 truncate text-micro font-normal text-fg-faint",
              reading && "font-mono",
            )}
          >
            {meta}
          </span>
        </button>
      </h2>
      <div
        id={id}
        hidden={!open}
        className={reading ? undefined : "px-1.5 pt-1 pb-4 wrap-anywhere"}
      >
        {children}
      </div>
    </section>
  );
}
