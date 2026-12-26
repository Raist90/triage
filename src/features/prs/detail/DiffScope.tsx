import { ChevronDown } from "lucide-react";
import type { Ref } from "react";
import type { useOwnerReview } from "./useOwnerReview";
export function DiffScope({
  review,
  selectRef,
  onChange,
}: {
  review: ReturnType<typeof useOwnerReview>;
  onChange: () => void;
  selectRef: Ref<HTMLSelectElement>;
}) {
  if (!review.comparable) return null;
  return (
    <div className="relative flex h-7 items-center gap-1 rounded-md bg-raised px-2 text-meta text-fg-muted focus-within:outline-1 focus-within:outline-accent">
      {review.useDelta ? "Since last review" : "Full PR diff"}
      <ChevronDown className="size-3" aria-hidden />
      <select
        ref={selectRef}
        aria-label="Diff scope"
        title={
          review.useDelta
            ? `${review.from.slice(0, 7)} → ${review.to.slice(0, 7)}`
            : undefined
        }
        value={review.useDelta ? "delta" : "full"}
        onChange={(event) => {
          onChange();
          if (event.target.value === "delta") review.showDelta();
          else review.showFull();
        }}
        className="absolute inset-0 w-full scheme-dark opacity-0"
      >
        <option value="delta" disabled={Boolean(review.fallback)}>
          Since last review
        </option>
        <option value="full">Full PR diff</option>
      </select>
    </div>
  );
}
