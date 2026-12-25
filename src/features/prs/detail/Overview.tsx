import type { ReactNode } from "react";
import { Disclosure } from "./Disclosure";
import { Markdown } from "../../../components/Markdown";
import { cx } from "../../../lib/cx";
import { openExternal } from "../../../lib/open";
import { formatRelative } from "../../../lib/time";
import type { ContextEntry } from "../../../lib/types";

export function Overview({
  title,
  description,
  entries = [],
  children,
}: {
  title: string;
  description: string;
  entries?: ContextEntry[];
  children?: ReactNode;
}) {
  return (
    <div className="px-(--detail-inset)">
      <div className="mx-auto flex max-w-190 flex-col gap-5.5 pt-6 pb-10 wrap-anywhere">
        <h1 className="text-pr-title font-semibold">{title}</h1>
        <Disclosure
          label="Description"
          reading
          meta={
            entries.length
              ? entries.length +
                " " +
                (entries.length === 1 ? "entry" : "entries")
              : null
          }
        >
          {entries.length ? (
            <div className="space-y-3">
              {entries.map((entry) => (
                <article
                  key={entry.id}
                  className="rounded-[11px] border border-line/75 bg-surface p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="shrink-0 font-mono text-[11px] text-fg-faint">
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
                        className="ml-auto min-w-0 truncate font-mono text-[11px] text-accent hover:underline"
                      >
                        {linkLabel(entry.url)}
                      </a>
                    ) : null}
                    <span
                      className={cx(
                        "shrink-0 font-mono text-[11px] text-fg-faint tabular-nums",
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
          ) : description.trim() ? (
            <article className="rounded-[11px] border border-line/75 bg-surface p-4">
              <Markdown>{description}</Markdown>
            </article>
          ) : (
            <p className="text-ui text-fg-muted">No description.</p>
          )}
        </Disclosure>
        {children}
      </div>
    </div>
  );
}

function linkLabel(raw: string): string {
  try {
    return new URL(raw).hostname;
  } catch {
    return raw;
  }
}
