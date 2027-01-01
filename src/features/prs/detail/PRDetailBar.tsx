import type { PR, LinkedPR } from "../../../lib/types";
import { useCopy } from "../../../lib/useCopy";
import { useUIStore } from "../../../stores/ui";
import { PRStateTag } from "../PRStateTag";
import { prStatus } from "../prStatus";
import { prKey } from "../deck";
import { readLinkedPRsFlag } from "../linked/linkedPRsFlag";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  GitBranch,
  ArrowLeft,
  Maximize2,
  Minimize2,
  PanelRight,
  RefreshCw,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, IconButton } from "../../../components/ui";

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
  pr,
  updated,
  onRefresh,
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
  /** Loaded PRs mount a review bar to toggle. */
  showBarToggle: boolean;
  pr?: PR;
  /** A remote update is waiting for an explicit refresh. */
  updated?: boolean;
  onRefresh?: () => void;
  /** Overflow menu; present once the PR and its controllers are loaded. */
  manage?: ReactNode;
}) {
  const previous = useUIStore((state) => state.linkedHistory[0]);
  const [linked] = useState(readLinkedPRsFlag);
  return (
    <div
      data-tauri-drag-region
      className="detail-header flex h-11.5 shrink-0 items-center gap-2 bg-canvas pr-3.5 pl-2.5 max-[541px]:gap-1 max-[541px]:px-1.5"
    >
      <IconButton
        label={previous ? `Back to ${previous}` : "Back to list"}
        onClick={onClose}
      >
        <ArrowLeft className="size-4" aria-hidden />
      </IconButton>
      <span className="flex min-w-0 items-center gap-1.5 font-mono text-meta font-medium text-fg">
        <span className="max-w-56 truncate" title={repo}>
          {repo}
        </span>
        <span className="shrink-0 text-fg-body">#{number}</span>
      </span>
      {pr && (pr.state !== "open" || updated) && (
        <PRStateTag
          status={
            pr.state !== "open" ? prStatus(pr) : updated ? "updated" : "open"
          }
        />
      )}
      {pr && pr.state === "open" && updated && onRefresh ? (
        <Button
          variant="outline"
          onClick={onRefresh}
          className="h-6! gap-1! px-1.5! text-meta font-medium"
        >
          <RefreshCw className="size-3.5" aria-hidden />
          Refresh
        </Button>
      ) : null}
      {pr?.branch && (
        <span className="hidden min-w-0 items-center gap-1.5 font-mono text-meta text-fg-muted cockpit:flex">
          <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-line-strong" />
          <SourceBranch key={pr.branch} branch={pr.branch} />
          {pr.baseBranch && (
            <>
              <ArrowRight
                className="size-3.5 shrink-0 text-fg-faint"
                aria-hidden
              />
              <TargetBranch
                key={pr.baseBranch}
                branch={pr.baseBranch}
                repo={repo}
                targets={linked ? (pr.linkedPRs ?? []) : []}
              />
            </>
          )}
        </span>
      )}
      <div
        data-tauri-drag-region
        className="detail-controls ml-auto flex shrink-0 items-center gap-1"
      >
        {showBarToggle ? (
          <>
            <Button
              variant="ghost"
              aria-pressed={barOpen}
              onClick={onToggleBar}
              className="h-6! gap-1.5! px-1.5! font-medium"
            >
              <PanelRight className="size-3.5" aria-hidden />
              Review
            </Button>
            <span aria-hidden className="mx-1 h-4 w-px bg-line-strong" />
          </>
        ) : null}
        <IconButton
          label={
            fullscreen
              ? "Exit fullscreen"
              : "Enter fullscreen, hide side panels"
          }
          className="size-6!"
          active={fullscreen}
          onClick={onToggleFullscreen}
        >
          {fullscreen ? (
            <Minimize2 className="size-3.5" aria-hidden />
          ) : (
            <Maximize2 className="size-3.5" aria-hidden />
          )}
        </IconButton>
        {manage}
      </div>
    </div>
  );
}

function SourceBranch({ branch }: { branch: string }) {
  const { copy, copied } = useCopy(branch);
  return (
    <button
      type="button"
      className="group flex h-6 min-w-0 items-center gap-1.5 rounded-sm bg-raised px-1.5 text-fg-body hover:bg-line hover:text-fg"
      onClick={copy}
      aria-label={`Copy source branch ${branch}`}
      title={copied ? "Copied" : `Copy ${branch}`}
    >
      <GitBranch className="size-3.5 shrink-0 text-fg-muted" aria-hidden />
      <span className="truncate">{branch}</span>
      <CopyMark copied={copied} />
    </button>
  );
}

function TargetBranch({
  branch,
  targets,
  repo,
}: {
  branch: string;
  targets: LinkedPR[];
  repo: string;
}) {
  const { copy, copied } = useCopy(branch);
  const open = useUIStore((state) => state.openLinkedPR);
  const target = targets[0];
  const label = (pr: LinkedPR) =>
    pr.repo.toLowerCase() === repo.toLowerCase() ? `#${pr.number}` : prKey(pr);
  return (
    <span className="group flex h-6 min-w-0 items-center rounded-sm bg-raised pl-1.5">
      {targets.length > 1 ? (
        <label className="relative flex min-w-0 items-center gap-1 text-fg-body focus-within:outline hover:text-fg">
          <span className="truncate">{branch}</span>
          <ChevronDown className="size-3 shrink-0" aria-hidden />
          <select
            aria-label={`Open linked PR for ${branch}`}
            value=""
            onChange={(event) => open(event.target.value)}
            className="absolute inset-0 w-full cursor-pointer opacity-0"
          >
            <option disabled value="">
              Choose a linked PR
            </option>
            {targets.map((pr) => (
              <option key={prKey(pr)} value={prKey(pr)}>
                {label(pr)} · {pr.title}
              </option>
            ))}
          </select>
        </label>
      ) : target ? (
        <button
          type="button"
          title={`${branch} · ${prKey(target)} · ${target.title}`}
          aria-label={`Open ${prKey(target)} · ${branch}`}
          onClick={() => open(prKey(target))}
          className="flex h-full min-w-0 items-center gap-1.5 text-fg-body hover:text-fg hover:underline"
        >
          <span className="truncate">{branch}</span>
          <span className="shrink-0 font-medium">{label(target)}</span>
        </button>
      ) : (
        <span className="truncate" title={branch}>
          {branch}
        </span>
      )}
      <button
        type="button"
        aria-label={`Copy target branch ${branch}`}
        title={copied ? "Copied" : `Copy ${branch}`}
        onClick={copy}
        className="grid size-6 shrink-0 place-items-center rounded-sm hover:bg-line hover:text-fg"
      >
        <CopyMark copied={copied} />
      </button>
    </span>
  );
}

function CopyMark({ copied }: { copied: boolean }) {
  return copied ? (
    <Check
      aria-label="Copied"
      className="copy-check size-3.5 shrink-0 text-accent"
    />
  ) : (
    <Copy
      aria-hidden
      className="size-3.5 shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
    />
  );
}
