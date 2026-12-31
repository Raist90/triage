import { parsePRTitle } from "../parsePRTitle";
import { CircleSlash, GitPullRequest } from "lucide-react";
import type { ReactNode } from "react";
import { Disclosure } from "./Disclosure";
import { Markdown } from "../../../components/Markdown";
import { cx } from "../../../lib/cx";
import { openExternal } from "../../../lib/open";
import { formatAgo, formatRelative } from "../../../lib/time";
import type { ContextEntry } from "../../../lib/types";

export function Overview({
  title,
  author,
  createdAt,
  description,
  entries = [],
  children,
}: {
  title: string;
  author?: string;
  createdAt?: string;
  description: string;
  entries?: ContextEntry[];
  children?: ReactNode;
}) {
  return (
    <div className="overview-content mx-auto flex w-full max-w-180 flex-col gap-6 px-(--detail-inset) pt-7 pb-10 wrap-anywhere max-[541px]:gap-4 max-[541px]:pt-4.5">
      <OverviewHeading title={title} author={author} createdAt={createdAt} />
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
              <article key={entry.id} className="reading-panel">
                <div className="flex items-center gap-2 px-5 pt-4 max-[541px]:px-3 max-[541px]:pt-3">
                  <span className="flex shrink-0 items-center gap-2 text-meta font-medium text-fg-muted">
                    {entry.source === "linear" ? (
                      <CircleSlash aria-hidden className="size-3.75" />
                    ) : (
                      <GitPullRequest aria-hidden className="size-3.75" />
                    )}
                    <span className="capitalize max-[541px]:sr-only">
                      {entry.source}
                    </span>
                  </span>
                  {!(
                    entry.source.toLowerCase() === "github" &&
                    entry.title.trim() === title.trim()
                  ) && (
                    <span className="min-w-0 truncate text-ui font-medium text-fg">
                      {entry.title}
                    </span>
                  )}
                  {entry.url ? (
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => {
                        event.preventDefault();
                        if (entry.url) void openExternal(entry.url);
                      }}
                      className="ml-auto shrink-0 text-meta text-fg-muted hover:text-fg hover:underline"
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
                <div className="px-5 pt-3 pb-5 max-[541px]:p-3">
                  <Markdown>{entry.body}</Markdown>
                </div>
              </article>
            ))}
          </div>
        ) : description.trim() ? (
          <article className="reading-panel p-5 max-[541px]:p-3">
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

export function OverviewHeading({
  title,
  author,
  createdAt,
}: {
  title: string;
  author?: string;
  createdAt?: string;
}) {
  const { subject, prefix } = parsePRTitle(title);
  const opened = createdAt ? formatAgo(createdAt) : "";
  return (
    <header>
      <h1
        title={title}
        className="font-display text-pr-title font-[650] tracking-[-0.03em] text-balance"
      >
        {subject}
      </h1>
      {(author || prefix) && (
        <p className="mt-2 text-ui text-fg-muted">
          <span className="font-medium text-fg-body">{author}</span>
          {author && opened && (
            <>
              {" "}
              opened{" "}
              <time
                dateTime={createdAt}
                className="font-mono text-meta tabular-nums"
              >
                {opened}
              </time>
            </>
          )}
          {prefix && (
            <>
              {author && " · "}
              <span className="font-mono text-meta">{prefix}</span>
            </>
          )}
        </p>
      )}
    </header>
  );
}
