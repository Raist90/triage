import {
  CircleX,
  MessageSquareWarning,
  GitPullRequest,
  GitPullRequestDraft,
} from "lucide-react";
import { cx } from "../../lib/cx";
import { formatAgo } from "../../lib/time";
import { failing, type DeckPR } from "./deck";
import { TargetLabel } from "./TargetLabel";

export function DeckRow({
  pr,
  optionId,
  cursor,
  selected,
  targets,
  muted,
  qualify,
  connectsBelow,
  onClick,
}: {
  pr: DeckPR;
  optionId: string;
  cursor: boolean;
  selected: boolean;
  connectsBelow: boolean;
  muted: boolean;
  qualify: boolean;
  targets?: DeckPR[];
  onClick: () => void;
}) {
  const StatusIcon = pr.isDraft ? GitPullRequestDraft : GitPullRequest;
  const updated = formatAgo(pr.updatedAt);
  const opened = pr.createdAt ? new Date(pr.createdAt) : null;
  return (
    <div role="row">
      <div
        id={optionId}
        role="gridcell"
        aria-selected={selected}
        onClick={onClick}
        className={cx(
          "relative mx-2 flex cursor-pointer items-start gap-2 rounded-sm p-2.5 text-left hover:text-fg motion-safe:transition-colors motion-safe:duration-100",
          selected
            ? "bg-accent/10 text-fg inset-ring inset-ring-fg/10"
            : muted
              ? "text-fg-muted hover:bg-raised"
              : "text-fg-body hover:bg-raised",
          cursor &&
            "group-focus-visible/grid:outline group-focus-visible/grid:-outline-offset-1 group-focus-visible/grid:outline-accent/45",
        )}
      >
        {connectsBelow && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-7.5 -bottom-2.5 left-4 w-px bg-line-strong"
          />
        )}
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
            <span className="font-mono tabular-nums">
              {qualify && pr.repo}#{pr.number}
            </span>
            {targets && <TargetLabel pr={pr} targets={targets} muted={muted} />}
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
                  {updated}
                </time>
              </>
            )}
            {failing(pr) && (
              <span title="Checks failing" className="shrink-0 text-danger">
                <CircleX
                  role="img"
                  aria-label="Checks failing"
                  className="size-3"
                />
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
          </span>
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
