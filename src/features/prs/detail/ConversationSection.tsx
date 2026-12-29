import { Disclosure } from "./Disclosure";
import type { Comment, InlineComment } from "../../../lib/types";
import { formatAgo } from "../../../lib/time";
import { Avatar } from "../../../components/Avatar";
import { actionFor, buildEntries } from "./conversationEntries";

export function ConversationSection({
  comments,
  inline,
  onFocusComment,
}: {
  comments: Comment[];
  inline: InlineComment[];
  onFocusComment: (comment: InlineComment) => void;
}) {
  const entries = buildEntries(comments, inline);

  return (
    <Disclosure label="Conversation" meta={entries.length}>
      {entries.length === 0 ? (
        <p className="px-2 text-meta text-fg-faint">No comments yet.</p>
      ) : (
        <div className="flex flex-col">
          {entries.map((entry) => {
            const comment = entry.comment;
            const content = (
              <>
                <Avatar name={entry.author} src={entry.avatarURL} />
                <div className="min-w-0">
                  <div className="flex min-w-0 items-baseline gap-1 text-meta text-fg-muted">
                    <span className="min-w-0 truncate font-medium text-fg-body">
                      {entry.author}
                    </span>
                    <span className="min-w-0 truncate">{actionFor(entry)}</span>
                    {comment?.pending ? (
                      <span className="inline-flex h-4.5 shrink-0 items-center rounded-sm bg-accent/10 px-1 font-sans text-micro text-accent">
                        Pending
                      </span>
                    ) : null}
                    <span className="ml-auto shrink-0 font-mono text-micro text-fg-faint">
                      {formatAgo(entry.createdAt)}
                    </span>
                  </div>
                  {entry.body.trim() ? (
                    <p className="mt-1 text-meta leading-[19px] wrap-anywhere whitespace-pre-wrap text-fg-body">
                      {entry.body}
                    </p>
                  ) : null}
                  {comment?.path ? (
                    <p className="mt-1 font-mono text-micro wrap-anywhere text-fg-faint">
                      {comment.path}
                      {comment.line ? `:${comment.line}` : ""}
                      {comment.outdated ? " · outdated" : ""}
                    </p>
                  ) : null}
                </div>
              </>
            );

            if (comment?.path) {
              return (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => onFocusComment(comment)}
                  title={`Jump to ${comment.path}${
                    comment.line ? `:${comment.line}` : ""
                  }`}
                  className="grid w-full grid-cols-[20px_minmax(0,1fr)] gap-2 px-2 py-[9px] text-left transition-colors first:pt-0.5 last:pb-0.5 hover:bg-surface focus-visible:bg-surface"
                >
                  {content}
                </button>
              );
            }
            return (
              <article
                key={entry.key}
                className="grid grid-cols-[20px_minmax(0,1fr)] gap-2 px-2 py-[9px] first:pt-0.5 last:pb-0.5"
              >
                {content}
              </article>
            );
          })}
        </div>
      )}
    </Disclosure>
  );
}
