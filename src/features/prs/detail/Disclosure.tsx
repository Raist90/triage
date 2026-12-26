import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cx } from "../../../lib/cx";

export function Disclosure({
  label,
  meta,
  reading = false,
  children,
}: {
  label: string;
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
            "flex w-full items-center gap-1.5 rounded-md hover:text-fg",
            reading
              ? "mb-3 h-7 text-prose font-semibold text-fg"
              : "h-10 px-3.5 text-ui font-medium text-fg-muted",
          )}
        >
          {label}
          <ChevronDown
            aria-hidden
            className={cx("size-3 shrink-0", !open && "-rotate-90")}
          />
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
        className={reading ? undefined : "px-1.5 pt-0.5 pb-3 wrap-anywhere"}
      >
        {children}
      </div>
    </section>
  );
}
