import { useDelayedLoading } from "../../lib/useDelayedLoading";
import { Skeleton } from "../../components/Skeleton";
import { prStatus } from "./prStatus";
import { parsePRTitle } from "./parsePRTitle";
import {
  MessageSquareWarning,
  GitPullRequest,
  GitPullRequestDraft,
} from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import { formatAgo, formatRelative } from "../../lib/time";
import { prIssueLabel, type DeckPR } from "./deck";
import { Avatar } from "../../components/Avatar";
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
  refreshing,
  selected,
  targets,
  muted,
  qualify,
  stack,
  onClick,
}: {
  pr: DeckPR;
  optionId: string;
  cursor: boolean;
  refreshing?: boolean;
  selected: boolean;
  stack?: StackRow;
  muted: boolean;
  qualify: boolean;
  targets?: DeckPR[];
  onClick: () => void;
}) {
  const loading = useDelayedLoading(!!refreshing);
  const status = prStatus(pr);
  const StatusIcon = status === "draft" ? GitPullRequestDraft : GitPullRequest;
  const [label, iconColor] = {
    merged: ["Merged", "text-merged"],
    closed: ["Closed", "text-danger"],
    merging: ["Merging", "text-fg-muted motion-safe:animate-pulse"],
    closing: ["Closing", "text-fg-muted motion-safe:animate-pulse"],
    draft: ["Draft", "text-fg-muted"],
    open: [
      "Ready for review",
      muted ? "text-fg-muted" : selected ? "text-accent" : "text-ready",
    ],
  }[status];
  const { label: issues } = prIssueLabel(pr);
  const updated = formatAgo(pr.updatedAt);
  const opened = pr.createdAt ? new Date(pr.createdAt) : null;
  return (
    <div role="row">
      <div
        id={optionId}
        role="gridcell"
        aria-selected={selected}
        aria-busy={loading.busy || undefined}
        onClick={loading.busy ? undefined : onClick}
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
        <div className="contents" inert={loading.busy}>
          {loading.visible ? (
            <Skeleton className="mt-0.5 size-3.5" />
          ) : (
            <StatusIcon
              role="img"
              aria-label={label}
              className={cx("mt-0.5 size-3.5 shrink-0", iconColor)}
            />
          )}
          <span className="relative min-w-0 flex-1">
            {loading.visible && (
              <span
                aria-hidden
                className="skeleton absolute inset-0 flex flex-col"
              >
                <Skeleton className="my-1 h-3 w-5/6" />
                <span className="flex-1 overflow-hidden">
                  <Skeleton className="my-1 h-3 w-2/5" />
                </span>
                <span className="mt-0.5 flex h-4 items-center gap-1.5">
                  <Skeleton round className="size-4" />
                  <Skeleton secondary className="h-2 w-9" />
                  <Skeleton secondary className="h-2 w-12" />
                </span>
              </span>
            )}
            <span className={loading.visible ? "invisible block" : "contents"}>
              <span
                title={pr.title}
                className={cx(
                  "line-clamp-2 font-display text-prose leading-5 tracking-[-0.01em] text-pretty wrap-anywhere",
                  selected ? "font-semibold" : "font-medium",
                )}
              >
                {parsePRTitle(pr.title).subject}
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 text-meta text-fg-muted">
                {pr.author && (
                  <span
                    role="img"
                    aria-label={`Author @${pr.author}`}
                    title={`@${pr.author}`}
                    className="flex shrink-0"
                  >
                    <Avatar
                      name={pr.author}
                      src={pr.authorAvatarURL}
                      size="xs"
                    />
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
                  <span
                    title="Changes requested"
                    className="shrink-0 text-fg-body"
                  >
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
          </span>
        </div>
      </div>
    </div>
  );
}
