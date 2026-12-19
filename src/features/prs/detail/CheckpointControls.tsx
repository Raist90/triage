import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../../../components/ui";
import type { useOwnerReview } from "./useOwnerReview";

export function CheckpointControls({
  review,
}: {
  review: ReturnType<typeof useOwnerReview>;
}) {
  const { status, to, pending, canMark, canAdvance, error } = review;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  if (!status) return null;
  if (status.status === "unavailable") {
    return (
      <Button disabled title="Review checkpoint unavailable">
        Mark reviewed
      </Button>
    );
  }
  const reviewed = status.status === "current";
  const hasOptions = reviewed || canAdvance;

  return (
    <div ref={wrapRef} className="relative flex items-center">
      {reviewed ? (
        <Button
          ref={triggerRef}
          aria-expanded={open}
          title={`Reviewed ${to.slice(0, 7)}`}
          onClick={() => setOpen(!open)}
        >
          <Check className="size-4" aria-hidden />
          Reviewed
          <ChevronDown className="size-4" aria-hidden />
        </Button>
      ) : (
        <>
          <Button
            disabled={!canMark || pending}
            onClick={() => void review.mark(false)}
          >
            {pending ? "Saving…" : "Mark reviewed"}
          </Button>
          {canAdvance ? (
            <IconButton
              ref={triggerRef}
              label="Review checkpoint options"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <ChevronDown className="size-4" aria-hidden />
            </IconButton>
          ) : null}
        </>
      )}
      {(hasOptions && open) || error ? (
        <div className="absolute top-full right-0 z-30 mt-1 min-w-max rounded-md border border-line-strong elevated p-1">
          {hasOptions && open ? (
            <Button
              disabled={pending || (!reviewed && !canMark)}
              onClick={() => {
                if (reviewed) {
                  setOpen(false);
                  review.undo();
                } else {
                  void review.mark(true);
                }
              }}
            >
              {reviewed ? "Mark unreviewed" : "Mark reviewed and next"}
            </Button>
          ) : null}
          {error ? (
            <p role="alert" className="w-56 p-2 text-meta text-danger">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function DiffScope({
  review,
}: {
  review: ReturnType<typeof useOwnerReview>;
}) {
  if (!review.comparable) return null;
  return (
    <select
      aria-label="Diff scope"
      title={
        review.useDelta
          ? `${review.from.slice(0, 7)} → ${review.to.slice(0, 7)}`
          : undefined
      }
      value={review.useDelta ? "delta" : "full"}
      onChange={(event) => {
        if (event.target.value === "delta") review.showDelta();
        else review.showFull();
      }}
      className="h-7 shrink-0 rounded-sm bg-surface px-2 text-meta text-fg-muted scheme-dark hover:text-fg"
    >
      <option value="delta" disabled={Boolean(review.fallback)}>
        Since last review
      </option>
      <option value="full">Full PR diff</option>
    </select>
  );
}
