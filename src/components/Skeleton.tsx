import { cx } from "../lib/cx";

export function Skeleton({
  className,
  secondary,
  round,
}: {
  className: string;
  secondary?: boolean;
  round?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "block shrink-0",
        round ? "rounded-full" : "rounded-sm",
        secondary ? "bg-fg/6" : "bg-fg/10",
        className,
      )}
    />
  );
}

export function ParagraphSkeleton() {
  return (
    <div aria-hidden className="skeleton flex flex-col gap-3 py-1">
      <Skeleton className="h-2.5 w-11/12" />
      <Skeleton className="h-2.5 w-4/5" />
      <Skeleton className="h-2.5 w-1/2" secondary />
    </div>
  );
}
