import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  EyeOff,
  MessageSquare,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { StatusIcon } from "../../../components/StatusBadge";
import { Button, IconButton } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import type { CheckState, PR } from "../../../lib/types";
import type { DiffSelection } from "./diffSelection";

/**
 * The one band between Context and code. It owns every PR-level diff fact and
 * the view controls; no second toolbar exists below it.
 */
export function DiffStrip({
  pr,
  stats,
  selection,
  showComments,
  onToggleComments,
  stripComments,
  onToggleStripComments,
  hideCosmetic,
  openRequest,
  onToggleHideCosmetic,
  mode,
  pager,
  renderFilesPopover,
}: {
  pr: PR;
  /** Facts for the diff on screen: the active commit in Commits mode. */
  stats?: { changedFiles: number; additions: number; deletions: number };
  selection: DiffSelection;
  showComments: boolean;
  onToggleComments: () => void;
  stripComments: boolean;
  onToggleStripComments: () => void;
  hideCosmetic: boolean;
  /** Bumped by `/`; opens the popover without owning its state here. */
  openRequest: number;
  onToggleHideCosmetic: () => void;
  /** Active grouped mode: drives the Files trigger label and pager copy. */
  mode: "files" | "steps" | "commits";
  /** Present in grouped modes: the active group and its neighbours. */
  pager?: {
    kind: "steps" | "commits";
    /** Zero-based index of the active group. */
    index: number;
    count: number;
    title: string;
    /** Short SHA label in Commits mode. */
    sha?: string;
    onPrevious: () => void;
    onNext: () => void;
  };
  /** Rendered next to the Files trigger; receives the close callback. */
  renderFilesPopover: (close: () => void) => ReactNode;
}) {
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
  // Commits mode only shows facts for a loaded commit diff, never the PR totals.
  const facts = mode === "commits" ? stats : pr;
  const factNodes: ReactNode[] = [];
  if (facts) {
    if (facts.changedFiles > 0) {
      factNodes.push(
        <span key="files">
          {facts.changedFiles} {facts.changedFiles === 1 ? "file" : "files"}
        </span>,
      );
    }
    factNodes.push(
      <span key="changes">
        <span className="text-accent">+{facts.additions}</span>{" "}
        <span className="text-danger">−{facts.deletions}</span>
      </span>,
    );
  }
  if (pr.commitCount > 0) {
    factNodes.push(
      <span key="commits">
        {pr.commitCount} {pr.commitCount === 1 ? "commit" : "commits"}
      </span>,
    );
  }
  if (showChecks) {
    factNodes.push(
      <StatusIcon key="checks" kind="check" state={checks} withLabel />,
    );
  }
  if (pr.headSHA) {
    factNodes.push(
      <span key="head" className="text-fg-faint">
        {pr.headSHA.slice(0, 7)}
      </span>,
    );
  }

  function closePopover() {
    setOpen(false);
  }

  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-y border-line bg-surface/50 px-6">
      <p className="flex min-w-0 items-center gap-2 overflow-hidden font-mono text-micro whitespace-nowrap text-fg-muted tabular-nums">
        {factNodes.map((node, index) => (
          <Fragment key={index}>
            {index > 0 ? <Dot /> : null}
            {node}
          </Fragment>
        ))}
      </p>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        {pager && pager.count > 1 ? (
          <div
            role="group"
            aria-label={
              pager.kind === "commits" ? "Commits" : "Walkthrough steps"
            }
            className="flex items-center gap-0.5"
          >
            <IconButton
              label={
                pager.kind === "commits"
                  ? "Previous commit (k)"
                  : "Previous step (k)"
              }
              disabled={pager.index === 0}
              onClick={pager.onPrevious}
            >
              <ChevronLeft className="size-4" aria-hidden />
            </IconButton>
            <Button
              variant="ghost"
              aria-haspopup="dialog"
              aria-expanded={open}
              title={pager.title}
              onClick={() => setOpen(true)}
            >
              <span className="font-mono text-micro text-fg-faint tabular-nums">
                {pager.index + 1}/{pager.count}
              </span>
              {pager.kind === "commits" && pager.sha ? (
                <span className="font-mono text-micro text-fg-muted tabular-nums">
                  {pager.sha.slice(0, 7)}
                </span>
              ) : null}
              <span className="max-w-56 truncate">{pager.title}</span>
            </Button>
            <IconButton
              label={
                pager.kind === "commits" ? "Next commit (j)" : "Next step (j)"
              }
              disabled={pager.index === pager.count - 1}
              onClick={pager.onNext}
            >
              <ChevronRight className="size-4" aria-hidden />
            </IconButton>
          </div>
        ) : null}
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
        {mode === "commits" ? null : (
          <IconButton
            label={
              showComments ? "Hide inline comments" : "Show inline comments"
            }
            active={showComments}
            onClick={onToggleComments}
          >
            <MessageSquare className="size-4" aria-hidden />
          </IconButton>
        )}
        <div ref={wrapRef} className="relative">
          <Button
            ref={triggerRef}
            variant="ghost"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
            className={cx(open && "bg-surface text-fg")}
          >
            {mode === "steps"
              ? "Steps"
              : mode === "commits"
                ? "Commits"
                : "Files"}
            <span className="font-mono text-micro text-fg-faint tabular-nums">
              {mode === "steps"
                ? (pager?.count ?? 0)
                : mode === "commits"
                  ? (pager?.count ?? pr.commitCount)
                  : selection.visible.length}
            </span>
          </Button>
          {open ? renderFilesPopover(closePopover) : null}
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
