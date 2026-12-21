import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorState } from "../../components/ErrorState";
import { describeError, getConfig, getPR } from "../../lib/api";
import { cx } from "../../lib/cx";
import { useLiveRefresh } from "../../lib/liveRefresh";
import { openExternal } from "../../lib/open";
import { diffQueryKey, loadDiffForHead, syncPRHead } from "../../lib/prRefresh";
import type {
  InlineComment,
  PRDependency,
  PRListResponse,
  ReviewFinding,
} from "../../lib/types";
import { useUIStore } from "../../stores/ui";
import { prKey as listPRKey } from "./deck";
import { filterPRs } from "./prFilters";
import { ContextRow } from "./detail/ContextRow";
import { DetailSkeleton } from "./detail/DetailSkeleton";
import { useOwnerReview } from "./detail/useOwnerReview";
import { CheckpointControls, DiffScope } from "./detail/CheckpointControls";
import { DiffDocument } from "./detail/DiffDocument";
import { ManageMenu } from "./detail/ManageMenu";
import { PRDetailBar } from "./detail/PRDetailBar";
import { PRDetailContext } from "./detail/PRDetailContext";
import { PRStatePanel } from "./detail/PRStatePanel";
import { PRSummary } from "./detail/PRSummary";
import { ReviewBar } from "./detail/ReviewBar";
import { isArtifactStale } from "./detail/artifact";
import { useArtifact } from "./detail/useArtifact";
import { usePRDependencies } from "./detail/usePRDependencies";
import { usePRMutations } from "./detail/usePRMutations";
import { useReview } from "./detail/useReview";
import type { DiffTarget } from "./diff/diffSelection";
import { ReviewFindingsContext } from "./diff/ReviewFindingsContext";
import { useDiffComments } from "./diff/useDiffComments";

const EMPTY_DEPENDENCIES: PRDependency[] = [];

type PRDetailProps = {
  repo: string;
  number: number;
  tabID?: string;
};

export function PRDetail({ repo, number, tabID }: PRDetailProps) {
  // Remount per PR so local UI state (context expansion, diff jump target) can
  // never leak from one pull request into the next.
  return (
    <PRDetailBody
      key={`${repo}#${number}`}
      repo={repo}
      number={number}
      tabID={tabID}
    />
  );
}

function PRDetailBody({ repo, number, tabID }: PRDetailProps) {
  const closeDetail = useUIStore((state) => state.closeDetail);
  const fullscreen = useUIStore((state) => state.detailFullscreen);
  const toggleFullscreen = useUIStore((state) => state.toggleDetailFullscreen);
  const barOpen = useUIStore((state) => state.reviewBarOpen);
  const toggleBar = useUIStore((state) => state.toggleReviewBar);
  const setShowDiffComments = useUIStore((state) => state.setShowDiffComments);
  const prKey = `${repo}#${number}`;
  // The selector is rendered in both the loaded and pending diff strips.
  const restoreScopeFocus = useRef(false);
  const scopeRef = useCallback((select: HTMLSelectElement | null) => {
    if (!select) return;
    if (restoreScopeFocus.current) {
      restoreScopeFocus.current = false;
      select.focus({ preventScroll: true });
    }
    return () => {
      restoreScopeFocus.current = document.activeElement === select;
    };
  }, []);

  // The Context row is collapsed by default and is the first thing Escape
  // closes, ahead of fullscreen.
  const [contextOpen, setContextOpen] = useState(false);
  // A diff jump owned by the bar; the token re-triggers the same target.
  const [diffTarget, setDiffTarget] = useState<DiffTarget | null>(null);

  // A row click lands on the document with Context collapsed. Apply it during
  // render (the React "adjust state when props change" pattern), then clear the
  // store intent in an effect so a refetch or remount cannot replay it.
  const detailIntent = useUIStore((state) => state.detailIntent);
  const clearDetailIntent = useUIStore((state) => state.clearDetailIntent);
  const [appliedIntent, setAppliedIntent] = useState<number | null>(null);
  if (
    detailIntent &&
    detailIntent.prKey === prKey &&
    detailIntent.token !== appliedIntent
  ) {
    setAppliedIntent(detailIntent.token);
    setContextOpen(false);
  }
  useEffect(() => {
    if (detailIntent && detailIntent.prKey === prKey) clearDetailIntent();
  }, [detailIntent, prKey, clearDetailIntent]);

  const mergePolls = useRef(0);
  // A live re-read must see GitHub's current state, so the next fetch bypasses
  // the server TTLs by reading this flag.
  const liveRefetch = useRef(false);
  const detailQuery = useQuery({
    queryKey: ["pr", repo, number],
    // A poll must bypass the server cache, which may have stored "unknown"
    // right after a draft toggle.
    queryFn: () => {
      const refresh = liveRefetch.current || mergePolls.current > 0;
      liveRefetch.current = false;
      return getPR({ repo, number, refresh });
    },
  });

  // A merged or closed PR is a receipt, not a live document: no poll, no diff
  // and no review actions. Every consumer below keys off this one fact.
  const pr = detailQuery.data?.pr;
  const isOpen = pr?.state === "open";

  // The open PR is what the user is reading, so it is the only detail worth
  // refreshing. The hook pauses on blur and backs off while nothing changes.
  useLiveRefresh(isOpen, detailQuery.data, detailQuery.refetch, () => {
    liveRefetch.current = true;
  });

  const headSHA = pr?.headSHA ?? "";
  const queryClient = useQueryClient();
  const diffQuery = useQuery({
    // A diff only describes one commit. Keying by SHA makes a moved head a
    // different query, so an older diff can never stand in for the new one.
    queryKey: diffQueryKey(repo, number, headSHA, pr?.baseSHA, pr?.baseBranch),
    // The loader also verifies the response SHA, so a head that moved between
    // the two requests cannot be cached under this key.
    queryFn: () =>
      loadDiffForHead(
        queryClient,
        repo,
        number,
        headSHA,
        false,
        pr?.baseSHA,
        pr?.baseBranch,
      ),
    enabled: headSHA !== "" && isOpen,
  });

  const ownerReview = useOwnerReview({
    repo,
    number,
    tabID,
    pr,
    status: detailQuery.data?.ownerCheckpoint,
    fullDiffReady: diffQuery.isSuccess,
    refresh: () => {
      liveRefetch.current = true;
      return detailQuery.refetch();
    },
  });

  const reviewArtifactQuery = useArtifact(
    repo,
    number,
    "review",
    Boolean(isOpen),
  );
  const explainArtifactQuery = useArtifact(
    repo,
    number,
    "explain",
    Boolean(isOpen),
  );
  const review = useReview(repo, number);
  const mutations = usePRMutations(repo, number);
  const dependencies = detailQuery.data?.dependencies ?? EMPTY_DEPENDENCIES;
  const dependencyController = usePRDependencies(repo, number);
  const configQuery = useQuery({ queryKey: ["config"], queryFn: getConfig });

  // The diff is the document; comments only load while the PR is open.
  const diffComments = useDiffComments(repo, number, Boolean(isOpen));

  // A published finding is rendered by its GitHub comment, so the index jump
  // targets that comment instead of a finding thread that no longer exists.
  // The comment's commit does not matter: only an anchor GitHub can still place
  // (not outdated) keeps the finding hidden. Comments can be hidden, so a
  // published target turns them on, exactly as focusComment does.
  function focusFinding(finding: ReviewFinding) {
    ownerReview.showFull();
    const published = diffComments.comments.find(
      (comment) => comment.findingID === finding.id && !comment.outdated,
    );
    if (published) setShowDiffComments(true);
    setDiffTarget({
      path: finding.file,
      line: finding.line,
      findingID: published ? undefined : finding.id,
      commentID: published?.id,
      token: Date.now(),
    });
  }

  // Conversation jumps land on the exact thread; comments can be hidden, so
  // the target also turns them on.
  function focusComment(comment: InlineComment) {
    ownerReview.showFull();
    setShowDiffComments(true);
    setDiffTarget({
      path: comment.path,
      line: comment.line,
      commentID: comment.id,
      token: Date.now(),
    });
  }

  const reviewOpen = review.open;
  const closeReview = review.closePanel;

  // A merged or closed PR has no review controls. Drop a form or confirmation
  // that was up when the state changed, so Escape and the receipt are clean.
  const closeConfirm = mutations.closeConfirm;
  const confirming = mutations.confirming;
  useEffect(() => {
    if (isOpen) return;
    if (reviewOpen) closeReview();
    if (confirming !== null) closeConfirm();
  }, [isOpen, reviewOpen, closeReview, confirming, closeConfirm]);

  // Escape must act on the committed state even when this listener has not been
  // rebound yet: after a merge the receipt is on screen while the old closure
  // still carries an open review form or confirmation. A ref keeps the handler
  // current instead of waiting for the effect to re-subscribe.
  const escape = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    escape.current = (event) => {
      if (event.key !== "Escape") return;
      // A line-comment composer or the Manage menu closes itself and marks the
      // event handled.
      if (event.defaultPrevented) return;
      event.preventDefault();
      // Confirmations and the review form outrank the document: they cannot
      // scroll away, so Escape clears them first. Then Context, then fullscreen,
      // then the detail itself.
      if (isOpen && confirming !== null) {
        closeConfirm();
        return;
      }
      if (isOpen && reviewOpen) {
        closeReview();
        return;
      }
      if (isOpen && contextOpen) {
        setContextOpen(false);
        return;
      }
      if (fullscreen) {
        toggleFullscreen();
        return;
      }
      closeDetail();
    };
  });

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      escape.current(event);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const refetchDetail = detailQuery.refetch;

  // GitHub computes mergeability asynchronously after a draft toggle. Poll a
  // few times, bypassing the cache, so the merge control becomes accurate.
  useEffect(() => {
    if (
      !pr ||
      pr.state !== "open" ||
      (pr.mergeable !== "unknown" && pr.mergeable !== undefined)
    ) {
      mergePolls.current = 0;
      return;
    }
    if (mergePolls.current >= 5) return;
    const timer = window.setTimeout(() => {
      mergePolls.current += 1;
      void refetchDetail();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [pr, refetchDetail]);

  // The bar's review line comes from the review artifact, not from the list's
  // reviewSummary (detail responses do not carry it).
  const artifact = reviewArtifactQuery.artifact;
  const artifactReview = artifact?.review;
  const reviewStale = isArtifactStale(
    artifact,
    reviewArtifactQuery.stale,
    pr?.headSHA,
  );
  const explainStale = isArtifactStale(
    explainArtifactQuery.artifact,
    explainArtifactQuery.stale,
    pr?.headSHA,
  );
  const currentReview = reviewStale ? undefined : artifactReview;
  const reviewError = reviewArtifactQuery.isError
    ? describeError(reviewArtifactQuery.error)
    : null;
  const explainError = explainArtifactQuery.isError
    ? describeError(explainArtifactQuery.error)
    : null;

  function openDependency(dependency: PRDependency) {
    if (dependency.state !== "open") {
      void openExternal(
        `https://github.com/${dependency.repo}/pull/${dependency.number}`,
      );
      return;
    }
    const scope = useUIStore.getState();
    const list = queryClient.getQueryData<PRListResponse>([
      "prs",
      scope.selectedRepo,
      scope.activeTabID,
    ]);
    const loaded = list
      ? filterPRs(list.prs, scope.prFilters).find(
          (row) =>
            row.repo.toLowerCase() === dependency.repo.toLowerCase() &&
            row.number === dependency.number,
        )
      : undefined;
    const key = loaded
      ? listPRKey(loaded)
      : `${dependency.repo}#${dependency.number}`;
    scope.selectPR(key);
    scope.setDetailIntent({ prKey: key, token: Date.now() });
    if (loaded) void syncPRHead(queryClient, loaded).catch(() => {});
  }

  // One value for the bar and the body. Stable as long as the PR and the two
  // memoized controllers are, so an unrelated pane render wakes no consumer.
  const detail = useMemo(
    () => (pr ? { pr, mutations, review, dependencies } : null),
    [pr, mutations, review, dependencies],
  );

  // Findings re-render every hunk that reads the context, so keep the value
  // stable unless the artifact or staleness actually changes.
  const findingsValue = useMemo(
    () => ({
      review: currentReview,
      artifact,
      stale: reviewStale,
    }),
    [currentReview, artifact, reviewStale],
  );

  // Pending and error are the only states without a loaded PR, so one element
  // fills the layout in both the loaded and the loading branch.
  const loadingOrError = detailQuery.isPending ? (
    <DetailSkeleton />
  ) : detailQuery.isError ? (
    <ErrorState
      title="Can’t load this pull request"
      message={describeError(detailQuery.error)}
      retrying={detailQuery.isFetching}
      onRetry={() => void detailQuery.refetch()}
    />
  ) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PRDetailBar
        repo={repo}
        number={number}
        branch={pr?.branch}
        baseBranch={pr?.baseBranch}
        fullscreen={fullscreen}
        barOpen={barOpen}
        onToggleBar={toggleBar}
        showBarToggle={isOpen}
        onClose={closeDetail}
        onToggleFullscreen={toggleFullscreen}
        url={pr?.url}
        checkpoint={
          isOpen ? (
            <CheckpointControls key={prKey} review={ownerReview} />
          ) : null
        }
        manage={
          detail ? (
            <ManageMenu
              pr={detail.pr}
              review={detail.review}
              mutations={detail.mutations}
            />
          ) : null
        }
      />

      {detail ? (
        <PRDetailContext value={detail}>
          {isOpen ? <PRStatePanel /> : null}

          {isOpen ? (
            <ReviewFindingsContext value={findingsValue}>
              <div
                className={cx(
                  "grid min-h-0 flex-1",
                  barOpen
                    ? "grid-cols-[minmax(0,1fr)_300px]"
                    : "grid-cols-1 wide:grid-cols-[minmax(0,1fr)_300px]",
                )}
              >
                <div className="flex min-h-0 min-w-0 flex-col">
                  <ContextRow
                    description={detail.pr.description}
                    entries={detailQuery.data?.context ?? []}
                    dependencies={dependencies}
                    repos={configQuery.data?.repos ?? []}
                    open={contextOpen}
                    onToggle={() => setContextOpen((current) => !current)}
                    onJumpToDependency={openDependency}
                    onAddDependency={dependencyController.add}
                    onRemoveDependency={dependencyController.remove}
                    dependencyPending={dependencyController.pending}
                    dependencyError={dependencyController.error}
                  />
                  <DiffDocument
                    pr={detail.pr}
                    prKey={prKey}
                    diffQuery={diffQuery}
                    comments={diffComments}
                    focusTarget={
                      ownerReview.useDelta
                        ? undefined
                        : (diffTarget ?? undefined)
                    }
                    scope={
                      ownerReview.comparable ? (
                        <DiffScope review={ownerReview} selectRef={scopeRef} />
                      ) : undefined
                    }
                    fallback={ownerReview.fallback}
                    delta={ownerReview.useDelta ? ownerReview.delta : undefined}
                  />
                </div>
                <ReviewBar
                  pr={detail.pr}
                  reviewArtifact={artifact}
                  previousReviews={reviewArtifactQuery.previous}
                  explainArtifact={explainArtifactQuery.artifact}
                  reviewStale={reviewStale}
                  explainStale={explainStale}
                  reviewLoading={reviewArtifactQuery.isPending}
                  reviewError={reviewError}
                  explainLoading={explainArtifactQuery.isPending}
                  explainError={explainError}
                  onRetryReview={() => void reviewArtifactQuery.refetch()}
                  onRetryExplain={() => void explainArtifactQuery.refetch()}
                  onFocusFinding={focusFinding}
                  inlineComments={diffComments.comments}
                  onFocusComment={focusComment}
                  open={barOpen}
                />
              </div>
            </ReviewFindingsContext>
          ) : (
            <PRSummary pr={detail.pr} />
          )}
        </PRDetailContext>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">{loadingOrError}</div>
        </div>
      )}
    </div>
  );
}
