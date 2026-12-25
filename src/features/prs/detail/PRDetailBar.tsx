import { ArrowLeft, Maximize2, Minimize2, PanelRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button, IconButton } from "../../../components/ui";
import { cx } from "../../../lib/cx";

/**
 * The detail bar: back, repository, number, branch and the pane controls.
 * Review state belongs to the review bar, so it is not printed here.
 */
export function PRDetailBar({
  repo,
  number,
  fullscreen,
  onClose,
  onToggleFullscreen,
  barOpen,
  onToggleBar,
  showBarToggle,
  branch,
  baseBranch,
  manage,
}: {
  repo: string;
  number: number;
  fullscreen: boolean;
  onClose: () => void;
  onToggleFullscreen: () => void;
  /** Reopened or closed from the labeled Review control at every width. */
  barOpen: boolean;
  onToggleBar: () => void;
  /** Only open PRs mount a review bar to toggle. */
  showBarToggle: boolean;
  /** Branch identity; present once the pull request has loaded. */
  branch?: string;
  /** Target branch, shown after an arrow. */
  baseBranch?: string;
  /** Overflow menu; present once the PR and its controllers are loaded. */
  manage?: ReactNode;
}) {
  return (
    <div
      data-tauri-drag-region
      className={cx(
        "flex h-11.5 shrink-0 items-center gap-2 px-2 max-[541px]:px-1",
        fullscreen && "bg-canvas",
      )}
    >
      <IconButton label="Back to list" onClick={onClose}>
        <ArrowLeft className="size-4" aria-hidden />
      </IconButton>
      <span className="max-w-56 min-w-0 shrink truncate font-mono text-meta text-fg-faint">
        {repo}
        <span className="px-1 text-line-strong">#</span>
        <span className="text-fg-muted">{number}</span>
      </span>
      {branch ? (
        <span className="hidden min-w-0 items-baseline gap-2 cockpit:flex">
          <span aria-hidden="true" className="shrink-0 text-line-strong">
            ·
          </span>
          <span className="min-w-0 truncate font-mono text-meta text-fg-faint">
            {branch}
            {baseBranch ? ` → ${baseBranch}` : null}
          </span>
        </span>
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {showBarToggle ? (
          <Button
            variant="ghost"
            aria-pressed={barOpen}
            onClick={onToggleBar}
            className={cx(barOpen && "bg-line text-fg!")}
          >
            <PanelRight className="size-4" aria-hidden />
            Review
          </Button>
        ) : null}
        <IconButton
          label={
            fullscreen
              ? "Exit fullscreen"
              : "Enter fullscreen, hide side panels"
          }
          active={fullscreen}
          onClick={onToggleFullscreen}
        >
          {fullscreen ? (
            <Minimize2 className="size-4" aria-hidden />
          ) : (
            <Maximize2 className="size-4" aria-hidden />
          )}
        </IconButton>
        {manage}
      </div>
    </div>
  );
}
