function initials(name: string): string {
  const parts = name.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  const single = parts[0] ?? name;
  return single.slice(0, 2).toUpperCase();
}

/**
 * 20px author mark: the GitHub avatar when the payload carries one, otherwise
 * initials in mono on a flat surface.
 */
export function Avatar({
  name,
  src,
  size = "md",
}: {
  name: string;
  src?: string;
  size?: "sm" | "md";
}) {
  const box = size === "sm" ? "size-4.5" : "size-5";
  if (src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        aria-hidden="true"
        className={`${box} shrink-0 rounded-full border border-line object-cover`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`flex ${box} shrink-0 items-center justify-center rounded-full border border-line bg-surface font-mono text-micro text-fg-muted`}
    >
      {initials(name)}
    </span>
  );
}
