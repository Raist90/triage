import { CircleSlash, GitPullRequest } from "lucide-react";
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
    <div className="overview-content mx-auto flex w-full max-w-190 flex-col gap-5.5 px-(--detail-inset) pt-6 pb-10 wrap-anywhere">
      <h1 className="text-pr-title font-semibold tracking-[-0.03em] text-balance">
        {title}
      </h1>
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
                  <span className="flex shrink-0 items-center gap-2 text-meta font-medium text-fg-muted">
                    {entry.source === "linear" ? (
                      <CircleSlash aria-hidden className="size-3.75" />
                    ) : (
                      <GitPullRequest aria-hidden className="size-3.75" />
                    )}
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
                      className="ml-auto min-w-0 truncate font-mono text-micro text-accent underline underline-offset-2"
                    >
                      {linkLabel(entry.source, entry.url)}{" "}
                      <span aria-hidden>↗</span>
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
  );
}

function linkLabel(source: string, raw: string): string {
  try {
    const { hostname, pathname } = new URL(raw);
    if (source === "linear" && hostname === "linear.app") {
      const key = pathname.match(
        /^\/[^/]+\/issue\/([A-Z][A-Z0-9]*-\d+)(?:\/|$)/,
      )?.[1];
      if (key) return key;
    }
    return hostname === "github.com" ? "View" : hostname;
  } catch {
    return raw;
  }
}
