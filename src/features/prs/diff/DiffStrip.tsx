import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  EyeOff,
  MessageSquare,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { StatusIcon } from "../../../components/StatusBadge";
import { Button, IconButton } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import type { CheckState, PR } from "../../../lib/types";
import type { DiffSelection } from "./diffSelection";

type DiffStripProps = {
  scope?: ReactNode;
  refreshing?: ReactNode;
  pr: PR;
  selection: DiffSelection;
  showComments: boolean;
  onToggleComments: () => void;
  stripComments: boolean;
  onToggleStripComments: () => void;
  hideCosmetic: boolean;
  /** Bumped by `/`; opens the popover without owning its state here. */
  openRequest: number;
  onToggleHideCosmetic: () => void;
  /** Present in Steps mode: the current step and its neighbours. */
  stepPager?: {
    /** Zero-based index of the active step. */
    index: number;
    count: number;
    title: string;
    onPrevious: () => void;
    onNext: () => void;
  };
  /** Rendered next to the Files trigger; receives the close callback. */
  renderFilesPopover: (close: () => void) => ReactNode;
};

/**
 * The one band between Context and code. It owns every PR-level diff fact and
 * the view controls; no second toolbar exists below it.
 */
export function DiffStrip({
  pr,
  scope,
  refreshing,
  selection,
  showComments,
  onToggleComments,
  stripComments,
  onToggleStripComments,
  hideCosmetic,
  openRequest,
  onToggleHideCosmetic,
  stepPager,
  renderFilesPopover,
}: DiffStripProps) {
  const [open, setOpen] = useState(false);
  const lastOpenRequest = useRef(openRequest);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (openRequest === lastOpenRequest.current) return;
    lastOpenRequest.current = openRequest;
    setOpen(true);
  }, [openRequest]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  // Escape belongs to the popover while it is open: without this it bubbles to
  // the detail's window handler and closes Context, fullscreen or the PR. The
  // filter input handles its own Escape first (clear, then close) and stops
  // propagation, so this listener only sees the other controls.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  // Closing hands focus back to the trigger for every close path (Escape,
  // outside pointerdown, selecting an entry), including keyboards.
  const wasOpen = useRef(false);
  useEffect(() => {
    const becameClosed = wasOpen.current && !open;
    wasOpen.current = open;
    if (becameClosed) triggerRef.current?.focus();
  }, [open]);

  const checks = pr.checkStatus as CheckState;
  const showChecks = checks !== "none";

  function closePopover() {
    setOpen(false);
  }

  return (
    <div className="@container shrink-0 border-b border-line bg-surface/50">
      <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
        <p className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden font-mono text-micro whitespace-nowrap text-fg-muted tabular-nums">
          {pr.changedFiles > 0 ? (
            <span>
              {pr.changedFiles} {pr.changedFiles === 1 ? "file" : "files"}
            </span>
          ) : null}
          {pr.changedFiles > 0 ? <Dot /> : null}
          <span>
            <span className="text-accent">+{pr.additions}</span>{" "}
            <span className="text-danger">−{pr.deletions}</span>
          </span>
          {pr.commitCount > 0 ? (
            <>
              <Dot />
              <span>
                {pr.commitCount} {pr.commitCount === 1 ? "commit" : "commits"}
              </span>
            </>
          ) : null}
          {showChecks ? (
            <>
              <Dot />
              <StatusIcon kind="check" state={checks} withLabel />
            </>
          ) : null}
          {pr.headSHA ? (
            <>
              <Dot />
              <span className="text-fg-faint">{pr.headSHA.slice(0, 7)}</span>
            </>
          ) : null}
        </p>

        {refreshing}
        {scope ? <div className="shrink-0">{scope}</div> : null}
        {stepPager && stepPager.count > 1 ? (
          <div
            role="group"
            aria-label="Walkthrough steps"
            className="order-last flex basis-full items-center justify-end gap-1 @min-[420px]:order-0 @min-[420px]:basis-auto"
          >
            <IconButton
              label="Previous step (k)"
              disabled={stepPager.index === 0}
              onClick={stepPager.onPrevious}
            >
              <ChevronLeft className="size-4" aria-hidden />
            </IconButton>
            <Button
              variant="ghost"
              aria-haspopup="dialog"
              aria-expanded={open}
              title={stepPager.title}
              onClick={() => setOpen(true)}
            >
              <span className="font-mono text-micro text-fg-faint tabular-nums">
                {stepPager.index + 1}/{stepPager.count}
              </span>
              <span className="hidden max-w-36 truncate @min-[640px]:inline">
                {stepPager.title}
              </span>
            </Button>
            <IconButton
              label="Next step (j)"
              disabled={stepPager.index === stepPager.count - 1}
              onClick={stepPager.onNext}
            >
              <ChevronRight className="size-4" aria-hidden />
            </IconButton>
          </div>
        ) : null}
        <div className="flex shrink-0 items-center gap-1">
          {selection.cosmeticFiles > 0 ? (
            <IconButton
              label="Hide cosmetic-only files"
              active={hideCosmetic}
              onClick={onToggleHideCosmetic}
            >
              <EyeOff className="size-4" aria-hidden />
            </IconButton>
          ) : null}
          <IconButton
            label={stripComments ? "Show code comments" : "Strip code comments"}
            active={stripComments}
            onClick={onToggleStripComments}
          >
            <Eraser className="size-4" aria-hidden />
          </IconButton>
          <IconButton
            label={
              showComments ? "Hide inline comments" : "Show inline comments"
            }
            active={showComments}
            onClick={onToggleComments}
          >
            <MessageSquare className="size-4" aria-hidden />
          </IconButton>
          <div ref={wrapRef} className="relative">
            <Button
              ref={triggerRef}
              variant="ghost"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpen((current) => !current)}
              className={cx(open && "bg-surface text-fg")}
            >
              {stepPager ? "Steps" : "Files"}
              <span className="font-mono text-micro text-fg-faint tabular-nums">
                {stepPager ? stepPager.count : selection.visible.length}
              </span>
            </Button>
            {open ? renderFilesPopover(closePopover) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function Dot() {
  return (
    <span
      aria-hidden="true"
      className="size-0.5 shrink-0 rounded-full bg-line-strong"
    />
  );
}
