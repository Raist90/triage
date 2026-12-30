type BrandMarkProps = { className?: string };

export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
      data-testid="brand-mark"
    >
      <rect
        x="3.6"
        y="4.4"
        width="10.4"
        height="3.6"
        rx="1.8"
        fill="currentColor"
        opacity="0.45"
      />
      <rect
        x="6.4"
        y="10.2"
        width="10.4"
        height="3.6"
        rx="1.8"
        fill="currentColor"
        opacity="0.7"
      />
      <rect
        x="9.2"
        y="16"
        width="10.4"
        height="3.6"
        rx="1.8"
        fill="var(--color-accent)"
      />
    </svg>
  );
}
