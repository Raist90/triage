export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-skeleton=""
      className={`block skeleton ${className ?? ""}`}
    />
  );
}
