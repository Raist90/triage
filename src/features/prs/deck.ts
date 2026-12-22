import type { PR, PRListResponse } from "../../lib/types";
import { mergeBlocker } from "./detail/usePRMutations";
import {
  linkedComponents,
  prKey,
  type DeckGroup,
  type DeckPR,
} from "./prLinks";

export { prKey };
export type { DeckGroup, DeckPR };

type DeckItem =
  { kind: "pr"; pr: DeckPR } | { kind: "group"; group: DeckGroup };

export function withOwnerSummaries(
  prs: PR[],
  summaries: PRListResponse["ownerSummaries"],
): DeckPR[] {
  if (!summaries) return prs;
  return prs.map((pr) => {
    const key = prKey(pr).toLowerCase();
    return {
      ...pr,
      ownerSummary: summaries?.[key],
    };
  });
}

/** Bucket ids are per tab; the same id always means the same predicate. */
export type DeckBucketID =
  | "blocked"
  | "first-pass"
  | "re-review"
  | "ready"
  | "waiting"
  | "review"
  | "needs"
  | "yours"
  | "drafts";

export type DeckSeverity = "blocked" | "warn" | "wait";

export type PRReasonKey =
  | "checks-failing"
  | "merge-conflict"
  | "changes-requested"
  | "blocking-findings"
  | "unsafe-verdict"
  | "checks-running"
  | "review-pending"
  | "new-push"
  | "target-changed"
  | "ready"
  | "approved"
  | "waiting"
  | "none";

export type PRReasonTone = "danger" | "warn" | "accent" | "muted";

export type PRReason = {
  key: PRReasonKey;
  text: string;
  tone: PRReasonTone;
};

const WAITING_REASON: PRReason = {
  key: "waiting",
  text: "Review checkpoint unavailable",
  tone: "muted",
};

type DeckBucket = {
  id: DeckBucketID;
  label: string;
  /** Top-level entries in this bucket, already ordered. */
  items: DeckItem[];
  /** Number of matching PRs in the bucket, including group members. */
  count: number;
};

export type Deck = {
  buckets: DeckBucket[];
};

type BucketDef = { id: DeckBucketID; label: string };

const BUCKETS: Record<string, BucketDef[]> = {
  mine: [
    { id: "blocked", label: "Needs a fix" },
    { id: "first-pass", label: "Unreviewed" },
    { id: "re-review", label: "Changes to review" },
    { id: "ready", label: "Ready to merge" },
    { id: "waiting", label: "Waiting" },
    { id: "drafts", label: "Your drafts" },
  ],
  review: [
    { id: "review", label: "Needs your review" },
    { id: "drafts", label: "Drafts" },
  ],
  all: [
    { id: "needs", label: "Needs you" },
    { id: "yours", label: "Your PRs" },
    { id: "waiting", label: "Waiting on author" },
    { id: "drafts", label: "Drafts" },
  ],
};

const SEVERITY_RANK: Record<DeckSeverity, number> = {
  blocked: 0,
  warn: 1,
  wait: 2,
};

function isDraft(pr: PR): boolean {
  return pr.isDraft;
}

function isMine(pr: PR, viewer: string): boolean {
  return viewer !== "" && pr.author.toLowerCase() === viewer.toLowerCase();
}

function failing(pr: PR): boolean {
  return pr.checkStatus === "failure" || pr.checkStatus === "error";
}

function pending(pr: PR): boolean {
  return pr.checkStatus === "pending" || pr.checkStatus === "expected";
}

function blockedState(pr: PR): boolean {
  return pr.reviewState === "changes_requested" || failing(pr);
}

function hasMergeConflicts(pr: PR): boolean {
  return pr.mergeable === "conflicting" || pr.mergeStateStatus === "dirty";
}

function ownerPriority(pr: DeckPR): {
  bucket: DeckBucketID;
  reason: PRReason;
} {
  const summary = pr.ownerSummary;
  const progress = summary?.progress;
  const checkpoint = progress?.checkpoint;
  const due: PRReason | null =
    progress?.status === "superseded"
      ? checkpoint?.baseBranch !== pr.baseBranch ||
        (checkpoint?.baseSHA ?? "") !== (pr.baseSHA ?? "")
        ? {
            key: "target-changed",
            text: "Target changed since review",
            tone: "accent",
          }
        : {
            key: "new-push",
            text: "New push since your review",
            tone: "accent",
          }
      : null;
  const merge = mergeBlocker(pr);
  const blocking = summary?.currentReview?.blocking ?? 0;
  let blocker: PRReason | null = null;
  if (pr.reviewState === "changes_requested")
    blocker = {
      key: "changes-requested",
      text: "Changes requested",
      tone: "danger",
    };
  else if (failing(pr))
    blocker = { key: "checks-failing", text: "Checks failing", tone: "danger" };
  else if (hasMergeConflicts(pr))
    blocker = {
      key: "merge-conflict",
      text: "Merge conflicts",
      tone: "danger",
    };
  else if (blocking > 0)
    blocker = {
      key: "blocking-findings",
      text: `${blocking} blocking finding${blocking === 1 ? "" : "s"}`,
      tone: "danger",
    };
  else if (summary?.currentReview?.safeToMerge === false)
    blocker = {
      key: "unsafe-verdict",
      text: "Review verdict: unsafe to merge",
      tone: "danger",
    };
  if (blocker)
    return {
      bucket: "blocked",
      reason: due
        ? { ...blocker, text: `${blocker.text} · ${due.text}` }
        : blocker,
    };
  if (due) return { bucket: "re-review", reason: due };
  if (progress?.status === "absent")
    return {
      bucket: "first-pass",
      reason: { key: "none", text: "", tone: "muted" },
    };
  if (progress?.status !== "current" && !pr.isDraft)
    return { bucket: "waiting", reason: WAITING_REASON };
  if (
    !pr.isDraft &&
    !merge &&
    pr.mergeStateStatus === "clean" &&
    !pending(pr) &&
    pr.reviewState !== "review_required"
  ) {
    return {
      bucket: "ready",
      reason: {
        key: "ready",
        text: "GitHub reports mergeable",
        tone: "accent",
      },
    };
  }
  if (pending(pr))
    return {
      bucket: "waiting",
      reason: { key: "checks-running", text: "Checks running", tone: "warn" },
    };
  if (pr.reviewState === "review_required")
    return {
      bucket: "waiting",
      reason: {
        key: "review-pending",
        text: "Required review pending",
        tone: "muted",
      },
    };
  if (merge === "disabled")
    return {
      bucket: "waiting",
      reason: {
        key: "waiting",
        text: "Squash merge unavailable",
        tone: "muted",
      },
    };
  if (merge === "blocked")
    return {
      bucket: "waiting",
      reason: { key: "waiting", text: "GitHub blocks merging", tone: "muted" },
    };
  if (pr.mergeStateStatus === "behind")
    return {
      bucket: "waiting",
      reason: {
        key: "waiting",
        text: "Branch needs updating",
        tone: "muted",
      },
    };
  if (pr.isDraft)
    return {
      bucket: "drafts",
      reason:
        progress?.status === "current"
          ? {
              key: "waiting",
              text: "Reviewed current revision",
              tone: "muted",
            }
          : WAITING_REASON,
    };
  return {
    bucket: "waiting",
    reason: {
      key: "waiting",
      text: "Merge eligibility pending",
      tone: "muted",
    },
  };
}

export function isReviewActionable(pr: DeckPR): boolean {
  return (
    !pr.isDraft &&
    (pr.ownerSummary?.progress.status === "absent" ||
      pr.ownerSummary?.progress.status === "superseded")
  );
}

/** Bucket assignment for one PR in the active tab. */
export function bucketFor(
  pr: DeckPR,
  tab: string,
  viewer: string,
): DeckBucketID {
  if (isDraft(pr)) return "drafts";
  if (tab === "mine") return ownerPriority(pr).bucket;
  const mine = isMine(pr, viewer);

  if (tab === "review") return "review";

  const needsYou = (mine && blockedState(pr)) || pr.reviewRequested === true;
  if (needsYou) return "needs";
  if (mine) return "yours";
  return "waiting";
}

/** The severity rail reflects row status. */
export function severityFor(pr: DeckPR): DeckSeverity {
  if (
    blockedState(pr) ||
    (pr.isDraft &&
      (hasMergeConflicts(pr) ||
        pr.ownerSummary?.currentReview?.blocking ||
        pr.ownerSummary?.currentReview?.safeToMerge === false))
  )
    return "blocked";
  if (pr.reviewState === "review_required" || pending(pr)) return "warn";
  return "wait";
}

/** Structured reason for one row, first match wins, shared by text and icon. */
export function reasonStatusFor(pr: DeckPR, tab?: string): PRReason {
  if (tab === "mine") return ownerPriority(pr).reason;
  if (pr.reviewState === "changes_requested")
    return {
      key: "changes-requested",
      text: "changes requested",
      tone: "danger",
    };
  if (failing(pr))
    return { key: "checks-failing", text: "checks failing", tone: "danger" };
  if (pr.isDraft && hasMergeConflicts(pr))
    return { key: "merge-conflict", text: "merge conflicts", tone: "danger" };
  if (pr.reviewRequested)
    return { key: "review-pending", text: "review requested", tone: "muted" };
  if (pending(pr))
    return { key: "checks-running", text: "checks running", tone: "warn" };
  if (pr.viewerReview === "approved")
    return { key: "approved", text: "you approved", tone: "accent" };
  if (pr.viewerReview === "changes_requested")
    return {
      key: "changes-requested",
      text: "you requested changes",
      tone: "danger",
    };
  if (pr.reviewState === "approved")
    return { key: "approved", text: "approved", tone: "accent" };
  if (pr.reviewState === "review_required")
    return { key: "review-pending", text: "review required", tone: "muted" };
  return { key: "none", text: "no review yet", tone: "muted" };
}

/** Exactly one reason string per row, first match wins. */
export function reasonFor(pr: DeckPR, tab?: string): string {
  return reasonStatusFor(pr, tab).text;
}

/** Waiting buckets are de-emphasised; drafts never are. */
export function isDim(
  pr: PR,
  tab: string,
  bucket: DeckBucketID | null,
): boolean {
  if (!bucket || isDraft(pr)) return false;
  return (
    (tab === "mine" && bucket === "waiting") ||
    (tab === "all" && bucket === "waiting")
  );
}

function compareDrafts(a: PR, b: PR): number {
  return (
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.repo.localeCompare(b.repo) ||
    a.number - b.number
  );
}

function compareRows(
  a: DeckPR,
  b: DeckPR,
  tab: string,
  viewer: string,
): number {
  if (isDraft(a) && isDraft(b)) return compareDrafts(a, b);
  const buckets = BUCKETS[tab] ?? BUCKETS.all;
  const aBucket = bucketFor(a, tab, viewer);
  const bBucket = bucketFor(b, tab, viewer);
  const bucketDelta =
    buckets.findIndex((bucket) => bucket.id === aBucket) -
    buckets.findIndex((bucket) => bucket.id === bBucket);
  if (bucketDelta !== 0) return bucketDelta;

  const severityDelta =
    SEVERITY_RANK[severityFor(a)] - SEVERITY_RANK[severityFor(b)];
  if (severityDelta !== 0) return severityDelta;

  return (
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.repo.localeCompare(b.repo) ||
    a.number - b.number
  );
}

/**
 * The list's current order. Bucket rank depends on the viewer in the `all` tab,
 * where `bucketFor` uses `isMine` to tell `needs` from `yours`; the `mine` and
 * `review` tabs ignore the viewer.
 */
export function deckOrder(
  prs: DeckPR[],
  tab: string,
  viewer: string,
): DeckPR[] {
  return [...prs].sort((a, b) => compareRows(a, b, tab, viewer));
}

/** Linked groups over the full loaded set, independent of search and filters. */
export function deckGroups(
  prs: DeckPR[],
  tab: string,
  viewer: string,
): DeckGroup[] {
  if (tab !== "mine") return [];
  return linkedComponents(deckOrder(prs, tab, viewer));
}

/**
 * Build the deck. `prs` must already be filtered and searched: bucket counts
 * and order describe the filtered set.
 */
export function buildDeck(prs: DeckPR[], tab: string, viewer: string): Deck {
  const ordered = deckOrder(prs, tab, viewer);
  const definitions = BUCKETS[tab] ?? BUCKETS.all;
  const itemsByBucket = new Map<DeckBucketID, DeckItem[]>();

  if (tab === "mine") {
    const groups = linkedComponents(ordered);
    const groupOf = new Map<string, DeckGroup>();
    for (const group of groups) {
      for (const member of group.members) groupOf.set(prKey(member), group);
    }
    const placed = new Set<string>();
    for (const pr of ordered) {
      const group = groupOf.get(prKey(pr));
      if (group) {
        if (placed.has(group.key)) continue;
        placed.add(group.key);
        // The first member in deck order determines the group’s priority.
        const bucket = bucketFor(pr, tab, viewer);
        const items = itemsByBucket.get(bucket) ?? [];
        items.push({ kind: "group", group });
        itemsByBucket.set(bucket, items);
      } else {
        const bucket = bucketFor(pr, tab, viewer);
        const items = itemsByBucket.get(bucket) ?? [];
        items.push({ kind: "pr", pr });
        itemsByBucket.set(bucket, items);
      }
    }
  } else {
    for (const pr of ordered) {
      const bucket = bucketFor(pr, tab, viewer);
      const items = itemsByBucket.get(bucket) ?? [];
      items.push({ kind: "pr", pr });
      itemsByBucket.set(bucket, items);
    }
  }

  const buckets: DeckBucket[] = definitions
    .map((def) => {
      const items = itemsByBucket.get(def.id) ?? [];
      const count = items.reduce(
        (total, item) =>
          total + (item.kind === "group" ? item.group.members.length : 1),
        0,
      );
      return { ...def, items, count };
    })
    .filter((bucket) => bucket.items.length > 0);

  return { buckets };
}
