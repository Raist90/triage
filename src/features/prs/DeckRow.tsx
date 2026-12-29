import {
  MessageSquareWarning,
  GitPullRequest,
  GitPullRequestDraft,
} from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import { formatAgo, formatRelative } from "../../lib/time";
import { failing, hasMergeConflicts, type DeckPR } from "./deck";
import { Avatar } from "./detail/Avatar";
import { TargetLabel } from "./TargetLabel";

export type StackRow = {
  lines: ReactNode;
  disclosure?: ReactNode;
  summary?: ReactNode;
  highlighted: boolean;
  joinedEdge?: "top" | "bottom";
  onTarget?: () => void;
  onHover: () => void;
};

export function DeckRow({
  pr,
  optionId,
  cursor,
  selected,
  targets,
  muted,
  showAuthor,
  qualify,
  stack,
  onClick,
}: {
  pr: DeckPR;
  optionId: string;
  cursor: boolean;
  selected: boolean;
  stack?: StackRow;
  muted: boolean;
  showAuthor: boolean;
  qualify: boolean;
  targets?: DeckPR[];
  onClick: () => void;
}) {
  const StatusIcon = pr.isDraft ? GitPullRequestDraft : GitPullRequest;
  const issues = [
    failing(pr) && "Checks failing",
    hasMergeConflicts(pr) && "Merge conflicts",
  ]
    .filter(Boolean)
    .join(" · ");
  const updated = formatAgo(pr.updatedAt);
  const opened = pr.createdAt ? new Date(pr.createdAt) : null;
  return (
    <div role="row">
      <div
        id={optionId}
        role="gridcell"
        aria-selected={selected}
        onClick={onClick}
        onMouseEnter={stack?.onHover}
        className={cx(
          "relative flex cursor-pointer items-start gap-2 py-2.5 pr-2.5 text-left hover:text-fg motion-safe:transition-colors motion-safe:duration-100",
          stack ? "pl-7" : "mx-2 pl-2.5",
          stack?.joinedEdge === "bottom"
            ? "rounded-t-sm"
            : stack?.joinedEdge === "top"
              ? "rounded-b-sm"
              : "rounded-sm",
          stack?.highlighted && !selected && "bg-raised/65",
          selected
            ? "bg-accent/10 text-fg inset-ring inset-ring-fg/10"
            : muted
              ? "text-fg-muted hover:bg-raised"
              : "text-fg-body hover:bg-raised",
          cursor &&
            "group-focus-visible/grid:outline group-focus-visible/grid:-outline-offset-1 group-focus-visible/grid:outline-accent/45",
        )}
      >
        {stack?.lines}
        <StatusIcon
          role="img"
          aria-label={pr.isDraft ? "Draft" : "Ready for review"}
          className={cx(
            "mt-0.5 size-3.5 shrink-0",
            pr.isDraft || muted
              ? "text-fg-muted"
              : selected
                ? "text-accent"
                : "text-ready",
          )}
        />
        <span className="min-w-0 flex-1">
          <span
            title={pr.title}
            className={cx(
              "line-clamp-2 font-display text-prose leading-5 tracking-[-0.01em] text-pretty wrap-anywhere",
              selected ? "font-semibold" : "font-medium",
            )}
          >
            {displayTitle(pr.title)}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-meta text-fg-muted">
            {showAuthor && pr.author && (
              <span
                role="img"
                aria-label={`Author @${pr.author}`}
                title={`@${pr.author}`}
                className="flex shrink-0"
              >
                <Avatar name={pr.author} src={pr.authorAvatarURL} size="xs" />
              </span>
            )}
            <span
              className={cx(
                "font-mono tabular-nums",
                qualify ? "min-w-0 truncate" : "shrink-0",
              )}
              title={qualify ? pr.repo : undefined}
            >
              {qualify && pr.repo}#{pr.number}
            </span>
            {targets && (
              <TargetLabel
                pr={pr}
                targets={targets}
                muted={muted}
                onOpen={stack?.onTarget}
              />
            )}
            {updated && (
              <>
                <span aria-hidden="true">·</span>
                <time
                  dateTime={pr.updatedAt}
                  className="truncate font-mono tabular-nums"
                  aria-label={`Updated ${updated}`}
                  title={
                    opened && !Number.isNaN(opened.getTime())
                      ? `Opened on ${opened.toLocaleDateString("en", { dateStyle: "medium" })}`
                      : undefined
                  }
                >
                  {stack ? formatRelative(pr.updatedAt) : updated}
                </time>
              </>
            )}
            {issues && (
              <span
                role="img"
                aria-label={issues}
                title={issues}
                className="flex size-3 shrink-0 items-center justify-center"
              >
                <span className="size-1.5 rounded-full bg-danger" />
              </span>
            )}
            {pr.reviewState === "changes_requested" && (
              <span title="Changes requested" className="shrink-0 text-fg-body">
                <MessageSquareWarning
                  role="img"
                  aria-label="Changes requested"
                  className="size-3"
                />
              </span>
            )}
            {stack?.disclosure}
          </span>
          {stack?.summary}
        </span>
      </div>
    </div>
  );
}

const COMMIT_TYPE: Record<string, true> = {
  build: true,
  chore: true,
  ci: true,
  docs: true,
  feat: true,
  fix: true,
  perf: true,
  refactor: true,
  revert: true,
  style: true,
  test: true,
  tests: true,
};

/** Drop a conventional-commit prefix and capitalize the subject. */
function displayTitle(title: string): string {
  const match = /^([A-Za-z][A-Za-z0-9-]*)(?:\([^)]*\))?!?:\s+(.+)$/.exec(title);
  const subject =
    match && COMMIT_TYPE[match[1].toLowerCase()] === true
      ? match[2].trim()
      : title;
  return subject.charAt(0).toUpperCase() + subject.slice(1);
}
