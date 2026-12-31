import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MAX_FINDING_CARDS } from "./findingLayout";
import { Button } from "../../../components/ui";
import {
  describeError,
  discardReviewDraft,
  publishReviewDraft,
} from "../../../lib/api";
import type { InlineComment, ReviewFinding } from "../../../lib/types";
import { refreshPRLists } from "../prListState";

/**
 * Publishes the review's findings into one pending review on GitHub. Nothing is
 * public until the review is submitted, and an existing draft is replaced only
 * when the user says so. Praise stays in Triage: it has no action for the
 * author.
 */
export function PublishDraft({
  repo,
  number,
  findings,
  comments,
  pending,
  onPublished,
}: {
  repo: string;
  number: number;
  findings: ReviewFinding[];
  /** Submitted and pending comments, used to find findings already published. */
  comments: InlineComment[];
  /** True when GitHub holds an unsubmitted review from the viewer. */
  pending: boolean;
  onPublished: (count: number) => void;
}) {
  const queryClient = useQueryClient();
  const publishable = findings.filter(
    (finding) => finding.severity !== "praise",
  );
  // The server builds its published set from the PR-wide comment list, which
  // excludes an unsubmitted draft, and skips a finding with a marker anchored
  // on the current diff. Match that: a pending draft's own comments are not
  // published, and an outdated submitted marker no longer owns its line, so
  // the finding can be published again.
  const published = new Set<string>();
  for (const comment of comments) {
    if (comment.findingID && !comment.pending && !comment.outdated) {
      published.add(comment.findingID);
    }
  }
  const unpublished = publishable.filter(
    (finding) => !published.has(finding.id),
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["pr", repo, number] });
    void queryClient.invalidateQueries({
      queryKey: ["pr-comments", repo, number],
    });
    void refreshPRLists(queryClient);
  };

  const publish = useMutation({
    mutationFn: (replace: boolean) =>
      publishReviewDraft({ repo, number, replace }),
    onSuccess: invalidate,
  });

  function publishDraft(replace: boolean) {
    publish.mutate(replace, {
      onSuccess: ({ comments }) => onPublished(comments),
    });
  }

  const discard = useMutation({
    mutationFn: () => discardReviewDraft({ repo, number }),
    onSuccess: invalidate,
  });

  // After the review is submitted every finding carries a live comment, so
  // there is nothing left to publish. A pending draft still offers discard.
  if (!pending && unpublished.length === 0) {
    return null;
  }
  // Replace rebuilds the draft from every finding the server will publish, so
  // it counts the same unpublished set as a plain publish.
  const count = unpublished.length;

  const busy = publish.isPending || discard.isPending;
  const failure = publish.error ?? discard.error;

  return (
    <div className="draft-footer flex flex-col gap-[7px] border-t border-line/75 bg-raised px-3.5 py-3">
      {pending ? (
        <>
          <p className="text-micro leading-4 text-fg-faint">
            A draft review on GitHub already carries these findings.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {count > 0 ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => publishDraft(true)}
              >
                {publish.isPending ? "Publishing…" : `Replace draft (${count})`}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => discard.mutate()}
            >
              {discard.isPending ? "Discarding…" : "Discard draft"}
            </Button>
          </div>
        </>
      ) : (
        <>
          <Button
            variant="primary"
            className="h-8! w-full justify-center font-semibold!"
            disabled={busy}
            onClick={() => publishDraft(false)}
          >
            {publish.isPending
              ? "Publishing…"
              : `Add ${count > MAX_FINDING_CARDS && count === findings.length ? "all " : ""}${count} finding${count === 1 ? "" : "s"} to draft`}
          </Button>
          <p className="text-center text-micro text-fg-muted">
            Only you can see the draft until you submit it.{" "}
          </p>
        </>
      )}

      {failure ? (
        <p role="alert" className="text-meta text-danger">
          {describeError(failure)}
        </p>
      ) : null}
    </div>
  );
}
