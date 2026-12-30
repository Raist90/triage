import { useState } from "react";

function initials(name: string): string {
  const parts = name.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  const single = parts[0] ?? name;
  return single.slice(0, 2).toUpperCase();
}

/**
 * author mark: the GitHub avatar when the payload carries one, otherwise
 * initials in mono on a flat surface.
 */
export function Avatar({
  name,
  src,
  size = "md",
}: {
  name: string;
  src?: string;
  size?: "xs" | "sm" | "md";
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const box = { xs: "size-4", sm: "size-4.5", md: "size-5" }[size];
  if (src && src !== failedSrc) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailedSrc(src)}
        aria-hidden="true"
        className={`${box} shrink-0 rounded-full border border-line object-cover`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`flex ${box} shrink-0 items-center justify-center rounded-full bg-line font-mono text-[10px] text-fg-body`}
    >
      {initials(name)}
    </span>
  );
}
