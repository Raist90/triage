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

  const sources = uniqueSources(entries);
  const visibleSources = sources.slice(0, 3);
  const extraSources = sources.length - visibleSources.length;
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
          "flex h-[39px] w-full items-center gap-2 px-3 text-left transition-colors hover:bg-surface/55",
          open && "bg-surface/30",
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
        {hasEntries ? (
          <span className="flex shrink-0 items-center gap-1">
            {visibleSources.map((source) => (
              <span
                key={source}
                className="inline-flex h-4.5 items-center rounded-full border border-line px-1 font-mono text-micro text-fg-muted"
              >
                {source}
              </span>
            ))}
            {extraSources > 0 ? (
              <span className="font-mono text-micro text-fg-faint">
                +{extraSources}
              </span>
            ) : null}
          </span>
        ) : null}
        <span className="shrink-0 font-mono text-micro text-fg-faint">
          {rightLabel}
        </span>
      </button>
      <div
        id={bodyID}
        hidden={!open}
        className="max-h-[40vh] overflow-y-auto px-3 pb-3 text-ui text-fg-body"
      >
        {hasEntries ? (
          <div className="max-w-[72ch] pt-1">
            {entries.map((entry) => (
              <article
                key={entry.id}
                className="border-b border-line py-2 last:border-b-0"
              >
                <div className="mb-1 flex items-center gap-2">
                  <span className="inline-flex h-4.5 shrink-0 items-center rounded-full border border-line px-1 font-mono text-micro text-fg-muted">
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

function uniqueSources(entries: ContextEntry[]): string[] {
  const seen = new Set<string>();
  const sources: string[] = [];
  for (const entry of entries) {
    if (seen.has(entry.source)) continue;
    seen.add(entry.source);
    sources.push(entry.source);
  }
  return sources;
}
