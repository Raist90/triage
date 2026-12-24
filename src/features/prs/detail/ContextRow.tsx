import { ChevronDown } from "lucide-react";
import { useId } from "react";
import { Markdown } from "../../../components/Markdown";
import { cx } from "../../../lib/cx";
import { openExternal } from "../../../lib/open";
import { formatRelative } from "../../../lib/time";
import type { ContextEntry } from "../../../lib/types";

/**
 * Context as one row: stored harness entries when present, otherwise the PR
 * body fallback. Collapsed by default; expands in place and stays read-only.
 */
export function ContextRow({
  description,
  entries = [],
  open,
  onToggle,
}: {
  description: string;
  entries?: ContextEntry[];
  open: boolean;
  onToggle: () => void;
}) {
  const bodyID = useId();
  const hasEntries = entries.length > 0;
  if (!hasEntries && description.trim() === "") return null;

  const preview = hasEntries ? (entries[0]?.title ?? "") : excerpt(description);
  const rightLabel = hasEntries
    ? `${entries.length} ${entries.length === 1 ? "entry" : "entries"}`
    : "PR body";

  return (
    <div className="shrink-0 border-b border-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={bodyID}
        className={cx(
          "flex h-9 w-full items-center gap-2 px-3 text-left transition-colors hover:bg-surface/60",
          open && "bg-surface",
        )}
      >
        <ChevronDown
          className={cx(
            "size-4 shrink-0 text-fg-faint transition-transform",
            !open && "-rotate-90",
          )}
          aria-hidden
        />
        <span className="shrink-0 text-meta font-medium text-fg-body">
          Context
        </span>
        {open ? null : (
          <span className="min-w-0 flex-1 truncate text-meta text-fg-faint">
            {preview}
          </span>
        )}
        <span className="shrink-0 font-mono text-micro text-fg-faint">
          {rightLabel}
        </span>
      </button>
      <div
        id={bodyID}
        hidden={!open}
        className="max-h-[40vh] overflow-y-auto px-4 pb-3 text-ui text-fg-body"
      >
        {hasEntries ? (
          <div className="max-w-[72ch] pt-1">
            {entries.map((entry) => (
              <article
                key={entry.id}
                className="border-b border-line py-2 last:border-b-0"
              >
                <div className="mb-1 flex items-center gap-2">
                  <span className="shrink-0 font-mono text-micro text-fg-faint">
                    {entry.source}
                  </span>
                  <span className="min-w-0 truncate text-meta font-medium text-fg">
                    {entry.title}
                  </span>
                  {entry.url ? (
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => {
                        event.preventDefault();
                        if (entry.url) void openExternal(entry.url);
                      }}
                      className="ml-auto shrink-0 font-mono text-micro text-accent hover:underline"
                    >
                      {linkLabel(entry.url)}
                    </a>
                  ) : null}
                  <span
                    className={cx(
                      "shrink-0 font-mono text-micro text-fg-faint tabular-nums",
                      !entry.url && "ml-auto",
                    )}
                  >
                    {formatRelative(entry.createdAt)}
                  </span>
                </div>
                <div className="text-meta text-fg-muted">
                  <Markdown>{entry.body}</Markdown>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="max-w-[72ch]">
            <Markdown>{description}</Markdown>
          </div>
        )}
      </div>
    </div>
  );
}

/** First meaningful line of the body, markdown markers stripped. */
function excerpt(description: string): string {
  const line =
    description
      .split("\n")
      .map((candidate) => candidate.trim())
      .find((candidate) => candidate !== "") ?? "";
  return line
    .replace(/^#+\s*/, "")
    .replace(/^[-*>\s]+/, "")
    .slice(0, 160);
}

function linkLabel(raw: string): string {
  try {
    return new URL(raw).hostname;
  } catch {
    return raw;
  }
}
