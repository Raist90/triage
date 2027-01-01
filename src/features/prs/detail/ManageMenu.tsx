import {
  Check,
  CircleX,
  ExternalLink,
  FilePenLine,
  GitMerge,
  MessageSquare,
  MoreHorizontal,
  Send,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import { openExternal } from "../../../lib/open";
import { useOverlaySide } from "../../../lib/useOverlaySide";
import { useUIStore } from "../../../stores/ui";
import type { PR } from "../../../lib/types";
import { type PRMutationController } from "./usePRMutations";
import { canManagePR, mergeBlocker, type MergeBlocker } from "./prActions";
import { canApprove, canReview, type ReviewController } from "./useReview";
import type { StackMergeBlocker } from "./useStackMergeBlocker";

const BLOCKER_NOTE: Record<Exclude<MergeBlocker, null>, string> = {
  disabled: "Squash merge is disabled for this repository.",
  draft: "Merge blocked while the pull request is a draft.",
  conflict: "Merge blocked by conflicts.",
  blocked: "Merge blocked by branch protection.",
  unknown: "Checking mergeability…",
};

/**
 * The detail bar's single overflow menu. GitHub and Manage actions share it;
 * outside click and capture Escape close it, Escape never reaches the pane.
 */
export function ManageMenu({
  pr,
  review,
  mutations,
  stackBlocker,
}: {
  pr: PR;
  review: ReviewController;
  mutations: PRMutationController;
  stackBlocker?: StackMergeBlocker | null;
}) {
  const [open, setOpen] = useState(false);
  const setReviewBarOpen = useUIStore((state) => state.setReviewBarOpen);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const placement = useOverlaySide({
    anchorRef: wrapRef,
    panelRef: menuRef,
    open,
  });

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  const reviewable = canReview(pr);
  const manageable = canManagePR(pr);
  const actions = reviewable || manageable;
  if (!pr.url && !actions) return null;

  const blocker = mergeBlocker(pr);
  const stackNote = stackBlockerNote(stackBlocker);
  const mergeNote =
    stackNote ?? (blocker ? BLOCKER_NOTE[blocker] : "Squash merge");
  const close = () => setOpen(false);

  return (
    <div ref={wrapRef} className="relative">
      <IconButton
        ref={triggerRef}
        label="More actions"
        className="size-6!"
        aria-haspopup="true"
        aria-expanded={open}
        active={open}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal className="size-3.5" aria-hidden />
      </IconButton>

      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Pull request actions"
          style={{ maxHeight: placement.maxHeight }}
          className={cx(
            "absolute right-0 z-30 w-65 max-w-[calc(100vw-24px)] surface-in overflow-y-auto elevated p-2",
            placement.side === "up" ? "bottom-full mb-1" : "top-full mt-1",
          )}
        >
          {pr.url ? (
            <>
              <MenuItem
                icon={<ExternalLink className="size-3.5" />}
                onClick={() => {
                  void openExternal(pr.url ?? "");
                  close();
                }}
              >
                Open on GitHub
              </MenuItem>
              {actions ? (
                <span aria-hidden="true" className="my-1 block h-px bg-line" />
              ) : null}
            </>
          ) : null}

          {reviewable ? (
            <>
              {pr.viewerReview === "approved" ? (
                <MenuItem disabled icon={<Check className="size-3.5" />}>
                  Approved
                </MenuItem>
              ) : canApprove(pr) ? (
                <MenuItem
                  icon={<Check className="size-3.5" />}
                  disabled={review.pending}
                  onClick={() => {
                    setReviewBarOpen(true);
                    review.submit("APPROVE", "");
                    close();
                  }}
                >
                  Approve pull request
                </MenuItem>
              ) : null}
              <MenuItem
                icon={<MessageSquare className="size-3.5" />}
                disabled={review.pending}
                onClick={() => {
                  setReviewBarOpen(true);
                  review.openPanel();
                  close();
                }}
              >
                Request changes…
              </MenuItem>
            </>
          ) : null}

          {manageable ? (
            <>
              {reviewable ? (
                <span aria-hidden="true" className="my-1 block h-px bg-line" />
              ) : null}
              <MenuItem
                icon={
                  pr.isDraft ? (
                    <Send className="size-3.5" />
                  ) : (
                    <FilePenLine className="size-3.5" />
                  )
                }
                disabled={mutations.pending}
                onClick={() => {
                  mutations.toggleDraft(!pr.isDraft);
                  close();
                }}
              >
                {pr.isDraft ? "Ready for review" : "Convert to draft"}
              </MenuItem>
              <MenuItem
                icon={<CircleX className="size-3.5" />}
                danger
                disabled={mutations.pending}
                onClick={() => {
                  mutations.openCloseConfirm();
                  close();
                }}
              >
                Close pull request
              </MenuItem>
              <MenuItem
                icon={<GitMerge className="size-3.5" />}
                disabled={
                  mutations.pending || blocker !== null || stackNote !== null
                }
                title={mergeNote}
                onClick={() => {
                  mutations.openMergeConfirm(pr.headSHA);
                  close();
                }}
              >
                Squash merge
              </MenuItem>
              {blocker || stackNote ? (
                <p className="mt-1 border-t border-line px-2 py-1 text-micro text-fg-faint">
                  {mergeNote}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function MenuItem({
  icon,
  danger = false,
  disabled = false,
  title,
  onClick,
  children,
}: {
  icon: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cx(
        "flex w-full items-center gap-2 rounded-sm p-2 text-left text-meta transition-colors disabled:cursor-not-allowed disabled:opacity-45",
        danger
          ? "text-danger hover:bg-surface"
          : "text-fg-muted hover:bg-surface hover:text-fg",
      )}
    >
      <span className={cx(danger ? "text-danger" : "text-fg-faint")}>
        {icon}
      </span>
      {children}
    </button>
  );
}

function stackBlockerNote(blocker: StackMergeBlocker | null | undefined) {
  if (!blocker) return null;
  if (blocker.kind === "updated") {
    return "Merge blocked until this pull request is refreshed.";
  }
  const label = `#${blocker.number}`;
  if (blocker.kind === "child-open") {
    return `Merge blocked until ${label} merges into this branch.`;
  }
  return `Merge blocked while ${label} is merging.`;
}
