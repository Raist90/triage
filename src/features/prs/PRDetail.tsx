import { useDelayedLoading } from "../../lib/useDelayedLoading";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useId,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ErrorState } from "../../components/ErrorState";
import { describeError, getPR } from "../../lib/api";
import { cx } from "../../lib/cx";
import { useLiveRefresh } from "../../lib/liveRefresh";
import {
  diffQueryKey,
  loadDiffForHead,
  refreshOpenPR,
} from "../../lib/prRefresh";
import type {
  InlineComment,
  PR,
  PRDetailResponse,
  ReviewFinding,
} from "../../lib/types";
import { useScrollEdges } from "../../lib/useScrollEdges";
import { reviewDock, useUIStore } from "../../stores/ui";
import { Overview } from "./detail/Overview";
import { ExplainSection } from "./detail/ExplainSection";
import { DetailSurfaceTabs } from "./detail/DetailSurfaceTabs";
import { DiffFacts } from "./diff/DiffFacts";
import { DetailSkeleton } from "./detail/DetailSkeleton";
import { useOwnerReview } from "./detail/useOwnerReview";
import { DiffScope } from "./detail/DiffScope";
import { DiffDocument } from "./detail/DiffDocument";
import { ManageMenu } from "./detail/ManageMenu";
import { PRDetailBar } from "./detail/PRDetailBar";
import { PRDetailContext } from "./detail/PRDetailContext";
import { PRStatePanel } from "./detail/PRStatePanel";
import { ReviewBar } from "./detail/ReviewBar";
import { isArtifactStale } from "./detail/artifact";
import { useArtifact } from "./detail/useArtifact";
import { usePRMutations } from "./detail/usePRMutations";
import { useStackMergeBlocker } from "./detail/useStackMergeBlocker";
import { updatePRLists, applyOverlayToPR, usePROverlays } from "./prOverlays";
import {
  clearPRUpdated,
  forgetUpdatedPR,
  hasPRChanges,
  markPRAccepted,
  markPRUpdated,
  usePRAccepted,
  usePRUpdates,
} from "./prUpdates";
import { useReview } from "./detail/useReview";
import type { DiffTarget } from "./diff/diffSelection";
import { ReviewFindingsContext } from "./diff/ReviewFindingsContext";
import { useDiffComments } from "./diff/useDiffComments";

type PRDetailProps = {
  repo: string;
  number: number;
};

export function PRDetail({ repo, number }: PRDetailProps) {
  // Remount per PR so local UI state (active tab, diff jump target) can
  // never leak from one pull request into the next.
  return <PRDetailBody key={`${repo}#${number}`} repo={repo} number={number} />;
}

function PRDetailBody({ repo, number }: PRDetailProps) {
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

  const [diff, setDiff] = useState(false);
  const id = useId();
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const jumpToken = useRef(0);
  const setBar = useUIStore((s) => s.setReviewBarOpen);
  function revealDiff() {
    setDiff(true);
    ownerReview.showFull();
    if (!window.matchMedia(reviewDock).matches) setBar(false);
  }
  // A diff jump owned by the bar; the token re-triggers the same target.
  const [diffTarget, setDiffTarget] = useState<DiffTarget | null>(null);

  // A row click lands on Overview. Apply it during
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
    setDiff(false);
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

  // Optimistic mutations show their result in the detail on the same frame,
  // while the overlay is still pending on GitHub.
  const overlays = usePROverlays();
  const overlay = overlays[prKey];
  const qc = useQueryClient();
  const updates = usePRUpdates();
  const updated = Boolean(updates[prKey]);
  const accepted = usePRAccepted(prKey);
  const latest = detailQuery.data;
  const [seen, setSeen] = useState(latest);
  const [held, setHeld] = useState<PRDetailResponse | undefined>(undefined);
  const [lastAccepted, setLastAccepted] = useState(accepted);
  const [localPatch, setLocalPatch] = useState<Partial<PR> | null>(null);
  const [clearToken, setClearToken] = useState(0);

  const acceptedChanged = accepted !== lastAccepted;
  if (acceptedChanged) {
    setLastAccepted(accepted);
    setHeld(undefined);
    setLocalPatch(null);
    setClearToken((value) => value + 1);
  }
  if (latest !== seen) {
    setSeen(latest);
    if (latest && !acceptedChanged) {
      const previous = held ?? seen;
      if (!previous) {
        // The first answer opens the PR.
      } else if (shouldAdopt(latest, localPatch)) {
        setLocalPatch(null);
        setHeld(undefined);
        setClearToken((value) => value + 1);
      } else if (hasPRChanges(previous.pr, latest.pr)) {
        if (!held) setHeld(previous);
      }
    }
  }
  useEffect(() => {
    if (held && latest && hasPRChanges(held.pr, latest.pr)) {
      markPRUpdated(qc, prKey);
    }
  }, [held, latest, qc, prKey]);
  useEffect(() => {
    if (clearToken > 0) clearPRUpdated(qc, prKey);
  }, [clearToken, qc, prKey]);
  // Leaving the PR drops a held snapshot so the next visit re-reads it.
  useEffect(
    () => () => {
      forgetUpdatedPR(qc, prKey);
    },
    [qc, prKey],
  );

  const showing = held ?? latest;
  const basePr = showing?.pr;
  const pr = basePr ? applyOverlayToPR(basePr, overlay) : undefined;
  const isOpen = pr?.state === "open";

  // Merging advances the base branch and drops the owner checkpoint. Keep
  // the comparison already on screen for this head until the reader leaves.
  const [lastOpen, setLastOpen] = useState<typeof latest>(undefined);
  if (basePr?.state === "open" && lastOpen !== showing) setLastOpen(showing);
  const comparison =
    !isOpen && lastOpen?.pr.headSHA === pr?.headSHA ? lastOpen : showing;
  const { baseSHA, baseBranch } = comparison?.pr ?? {};
  const headSHA = pr?.headSHA ?? "";
  const queryClient = useQueryClient();
  const diffQuery = useQuery({
    // A diff only describes one commit. Keying by SHA makes a moved head a
    // different query, so an older diff can never stand in for the new one.
    queryKey: diffQueryKey(repo, number, headSHA, baseSHA, baseBranch),
    // The loader also verifies the response SHA, so a head that moved between
    // the two requests cannot be cached under this key.
    queryFn: () =>
      loadDiffForHead(
        queryClient,
        repo,
        number,
        headSHA,
        false,
        baseSHA,
        baseBranch,
      ),
    enabled: headSHA !== "",
  });

  const ownerReview = useOwnerReview({
    repo,
    number,

    pr: comparison?.pr,
    status: comparison?.ownerCheckpoint,

    refresh: () => {
      liveRefetch.current = true;
      return detailQuery.refetch();
    },
  });

  const reviewArtifactQuery = useArtifact(repo, number, "review", Boolean(pr));
  const explainArtifactQuery = useArtifact(
    repo,
    number,
    "explain",
    Boolean(pr),
  );
  const review = useReview(repo, number);
  const stackBlocker = useStackMergeBlocker(pr, updated);
  const mutations = usePRMutations(repo, number, {
    onSettled: (patch) => {
      setLocalPatch(patch);
    },
  });

  // Detail polling can confirm completion even while the deck is frozen.
  const state = basePr?.state;
  useEffect(() => {
    if (state === "merged" || state === "closed")
      updatePRLists(queryClient, prKey, { state });
  }, [state, prKey, queryClient]);

  const diffComments = useDiffComments(repo, number, Boolean(pr));

  // The open PR is what the user is reading, so it is the only detail worth
  // refreshing. Polls pause during actions and an open review form so a late
  // answer cannot move the merge target or overwrite optimistic state.
  const liveDetail = Boolean(
    isOpen &&
    !mutations.pending &&
    mutations.confirming === null &&
    !review.open,
  );
  useLiveRefresh(liveDetail, detailQuery.data, detailQuery.refetch, () => {
    liveRefetch.current = true;
  });

  const confirmedSHA = mutations.confirmedSHA;
  const mergeHeadMoved = mutations.mergeHeadMoved;
  const latestPr = latest?.pr;
  useEffect(() => {
    if (mutations.confirming !== "merge" || !confirmedSHA || !latestPr) return;
    if (latestPr.headSHA !== confirmedSHA) mergeHeadMoved();
  }, [mutations.confirming, confirmedSHA, latestPr, mergeHeadMoved]);

  const refreshHeld = useCallback(async () => {
    await refreshOpenPR(queryClient, repo, number);
    const fresh = queryClient.getQueryData<PRDetailResponse>([
      "pr",
      repo,
      number,
    ]);
    if (fresh) updatePRLists(queryClient, prKey, fresh.pr);
    markPRAccepted(queryClient, prKey);
  }, [queryClient, repo, number, prKey]);

  // A published finding is rendered by its GitHub comment, so the index jump
  // targets that comment instead of a finding thread that no longer exists.
  // The comment's commit does not matter: only an anchor GitHub can still place
  // (not outdated) keeps the finding hidden. Comments can be hidden, so a
  // published target turns them on, exactly as focusComment does.
  function focusFinding(finding: ReviewFinding) {
    revealDiff();
    const published = diffComments.comments.find(
      (comment) => comment.findingID === finding.id && !comment.outdated,
    );
    if (published) setShowDiffComments(true);
    setDiffTarget({
      path: published?.path ?? finding.file,
      line: published?.line ?? finding.line,
      findingID: published ? undefined : finding.id,
      commentID: published?.id,
      token: ++jumpToken.current,
    });
  }

  // Conversation jumps land on the exact thread; comments can be hidden, so
  // the target also turns them on.
  function focusComment(comment: InlineComment) {
    revealDiff();
    setShowDiffComments(true);
    setDiffTarget({
      path: comment.path,
      line: comment.line,
      commentID: comment.id,
      token: ++jumpToken.current,
    });
  }

  const reviewOpen = review.open;
  const closeReview = review.closePanel;

  // Drop write controls once a merge or close settles.
  const closeConfirm = mutations.closeConfirm;
  const confirming = mutations.confirming;
  const pendingMutation = mutations.pending;
  useEffect(() => {
    if (isOpen || pendingMutation) return;
    if (reviewOpen) closeReview();
    if (confirming !== null) closeConfirm();
  }, [
    isOpen,
    pendingMutation,
    reviewOpen,
    closeReview,
    confirming,
    closeConfirm,
  ]);

  // Escape must act on the committed state even when this listener has not been
  // rebound yet: after a merge the old closure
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
      // scroll away, so Escape clears them first. Then fullscreen,
      // then the detail itself.
      if (isOpen && confirming !== null) {
        closeConfirm();
        return;
      }
      if (isOpen && reviewOpen) {
        closeReview();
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
    if (mutations.pending || mutations.confirming !== null) return;
    if (mergePolls.current >= 5) return;
    const timer = window.setTimeout(() => {
      mergePolls.current += 1;
      void refetchDetail();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [mutations.confirming, mutations.pending, pr, refetchDetail]);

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

  const overviewRef = useRef<HTMLDivElement>(null);
  const loading = useDelayedLoading(detailQuery.isPending, detailQuery.isError);
  const overviewEdges = useScrollEdges(
    overviewRef,
    !loading.busy && Boolean(pr) && !diff,
  );

  // One value for the bar and the body. Stable as long as the PR and the two
  // memoized controllers are, so an unrelated pane render wakes no consumer.
  const detail = useMemo(
    () => (pr ? { pr, mutations, review } : null),
    [pr, mutations, review],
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
  const loadingOrError = loading.busy ? (
    <DetailSkeleton
      repo={repo}
      number={number}
      visible={loading.visible}
      barOpen={barOpen}
    />
  ) : detailQuery.isError ? (
    <ErrorState
      title="Can’t load this pull request"
      message={describeError(detailQuery.error)}
      retrying={detailQuery.isFetching}
      onRetry={() => void detailQuery.refetch()}
    />
  ) : null;

  return (
    <div className="isolate flex h-full min-h-0 flex-col [--detail-inset:clamp(12px,1.5vw,24px)]">
      <PRDetailBar
        repo={repo}
        number={number}
        pr={loading.busy ? undefined : pr}
        fullscreen={fullscreen}
        barOpen={barOpen}
        updated={updated && pr?.state === "open"}
        onRefresh={() => void refreshHeld()}
        onToggleBar={toggleBar}
        showBarToggle={!loading.busy && Boolean(pr)}
        onClose={closeDetail}
        onToggleFullscreen={toggleFullscreen}
        manage={
          detail && !loading.busy ? (
            <ManageMenu
              pr={detail.pr}
              review={detail.review}
              mutations={detail.mutations}
              stackBlocker={stackBlocker}
            />
          ) : null
        }
      />

      {detail && !loading.busy ? (
        <PRDetailContext value={detail}>
          {isOpen ? <PRStatePanel /> : null}

          <ReviewFindingsContext value={findingsValue}>
            <div className="relative flex min-h-0 flex-1">
              <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
                <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 bg-canvas px-(--detail-inset) py-2 @max-[330px]:gap-x-1.5">
                  <DetailSurfaceTabs id={id} diff={diff} onChange={setDiff} />
                  {!diff && <DiffFacts pr={detail.pr} />}
                  <div className="contents" ref={setToolbar} />
                </div>
                <div
                  role="tabpanel"
                  tabIndex={0}
                  id={id + "OverviewPanel"}
                  aria-labelledby={id + "Overview"}
                  hidden={diff}
                  ref={overviewRef}
                  className={cx(
                    "min-h-0 flex-1 overflow-y-auto",
                    (overviewEdges === "top" || overviewEdges === "both") &&
                      "fade-top",
                  )}
                >
                  <Overview
                    title={detail.pr.title}
                    author={detail.pr.author}
                    createdAt={detail.pr.createdAt}
                    description={detail.pr.description}
                    entries={detailQuery.data?.context}
                  >
                    <ExplainSection
                      artifact={explainArtifactQuery.artifact}
                      stale={explainStale}
                      loading={explainArtifactQuery.isPending}
                      error={explainError}
                      onRetry={() => void explainArtifactQuery.refetch()}
                    />
                  </Overview>
                </div>
                <div
                  role="tabpanel"
                  tabIndex={0}
                  id={id + "DiffPanel"}
                  aria-labelledby={id + "Diff"}
                  hidden={!diff}
                  className="min-h-0 flex-1 flex-col [&:not([hidden])]:flex"
                >
                  <DiffDocument
                    active={diff}
                    toolbar={toolbar}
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
                        <DiffScope
                          review={ownerReview}
                          selectRef={scopeRef}
                          onChange={() => setDiffTarget(null)}
                        />
                      ) : undefined
                    }
                    fallback={ownerReview.fallback}
                    delta={ownerReview.useDelta ? ownerReview.delta : undefined}
                  />
                </div>
              </div>
              <ReviewBar
                pr={detail.pr}
                reviewArtifact={artifact}
                previousReviews={reviewArtifactQuery.previous}
                reviewStale={reviewStale}
                reviewLoading={reviewArtifactQuery.isPending}
                reviewError={reviewError}
                onRetryReview={() => void reviewArtifactQuery.refetch()}
                onFocusFinding={focusFinding}
                inlineComments={diffComments.comments}
                onFocusComment={focusComment}
                open={barOpen}
              />
            </div>
          </ReviewFindingsContext>
        </PRDetailContext>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">{loadingOrError}</div>
        </div>
      )}
    </div>
  );
}

function matchesPatch(pr: PR, patch: Partial<PR>): boolean {
  return (Object.keys(patch) as (keyof PR)[]).every(
    (field) => pr[field] === patch[field],
  );
}

function shouldAdopt(
  next: PRDetailResponse,
  patch: Partial<PR> | null,
): boolean {
  if (next.pr.state === "merged" || next.pr.state === "closed") return true;
  return patch !== null && matchesPatch(next.pr, patch);
}
