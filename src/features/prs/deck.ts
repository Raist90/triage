import type {
  OwnerSummary,
  PR,
  PRListDependency,
  PRListResponse,
} from "../../lib/types";
import { mergeBlocker } from "./detail/usePRMutations";
import { linkedComponents } from "./prLinks";

export type DeckPR = PR & {
  ownerSummary?: OwnerSummary;
  dependencies?: PRListDependency[];
};

export type DeckGroup = {
  /** Sorted member keys joined, so identity follows membership. */
  key: string;
  anchor: DeckPR;
  /** Anchor first, then merge order. */
  members: DeckPR[];
  allKeys: Set<string>;
};

type DeckItem =
  { kind: "pr"; pr: DeckPR } | { kind: "group"; group: DeckGroup };

export function withOwnerSummaries(
  prs: PR[],
  summaries: PRListResponse["ownerSummaries"],
  dependencies?: PRListResponse["dependencies"],
): DeckPR[] {
  if (!summaries && !dependencies) return prs;
  return prs.map((pr) => {
    const key = prKey(pr).toLowerCase();
    return {
      ...pr,
      ownerSummary: summaries?.[key],
      dependencies: dependencies?.[key],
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

type DeckBucket = {
  id: DeckBucketID;
  label: string;
  /** Top-level entries in this bucket, already ordered. */
  items: DeckItem[];
};

/** A rendered row in cursor order. */
type DeckRowRef = {
  pr: DeckPR;
  bucket: DeckBucketID;
};

export type Deck = {
  buckets: DeckBucket[];
  /** Every PR row of every non-empty bucket, in visual order. */
  rows: DeckRowRef[];
};

type BucketDef = { id: DeckBucketID; label: string };

const BUCKETS: Record<string, BucketDef[]> = {
  mine: [
    { id: "blocked", label: "Needs a fix" },
    { id: "first-pass", label: "Needs first pass" },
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

export function prKey(pr: Pick<PR, "repo" | "number">): string {
  return `${pr.repo}#${pr.number}`;
}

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

/** First unresolved direct dependency and the count of unresolved links. */
function directDependencyWait(pr: DeckPR): string | null {
  const unresolved = (pr.dependencies ?? []).filter(
    (dependency) => dependency.state !== "merged",
  );
  const first = unresolved[0];
  if (!first) return null;
  const base = `Waiting on ${first.repo} #${first.number}`;
  return unresolved.length > 1
    ? `${base} · ${unresolved.length} unresolved`
    : base;
}

function ownerPriority(pr: DeckPR): { bucket: DeckBucketID; reason: string } {
  const summary = pr.ownerSummary;
  const progress = summary?.progress;
  const checkpoint = progress?.checkpoint;
  const due =
    progress?.status === "superseded"
      ? checkpoint?.baseBranch !== pr.baseBranch ||
        (checkpoint?.baseSHA ?? "") !== (pr.baseSHA ?? "")
        ? "Target changed since review"
        : "New push since your review"
      : progress?.status === "absent"
        ? "Needs first pass"
        : null;
  const merge = mergeBlocker(pr);
  const blocking = summary?.currentReview?.blocking ?? 0;
  let blocker: string | null = null;
  if (pr.reviewState === "changes_requested") blocker = "Changes requested";
  else if (failing(pr)) blocker = "Checks failing";
  else if (hasMergeConflicts(pr)) blocker = "Merge conflicts";
  else if (blocking > 0)
    blocker = `${blocking} blocking finding${blocking === 1 ? "" : "s"}`;
  else if (summary?.currentReview?.safeToMerge === false)
    blocker = "Review verdict: unsafe to merge";
  if (blocker)
    return { bucket: "blocked", reason: due ? `${blocker} · ${due}` : blocker };
  if (due)
    return {
      bucket: progress?.status === "superseded" ? "re-review" : "first-pass",
      reason: due,
    };
  const dependencyWait = directDependencyWait(pr);
  if (dependencyWait) return { bucket: "waiting", reason: dependencyWait };
  if (progress?.status !== "current" && !pr.isDraft)
    return { bucket: "waiting", reason: "Review checkpoint unavailable" };
  if (
    !pr.isDraft &&
    !merge &&
    pr.mergeStateStatus === "clean" &&
    !pending(pr) &&
    pr.reviewState !== "review_required"
  ) {
    return { bucket: "ready", reason: "GitHub reports mergeable" };
  }
  if (pending(pr)) return { bucket: "waiting", reason: "Checks running" };
  if (pr.reviewState === "review_required")
    return { bucket: "waiting", reason: "Required review pending" };
  if (merge === "disabled")
    return { bucket: "waiting", reason: "Squash merge unavailable" };
  if (merge === "blocked")
    return { bucket: "waiting", reason: "GitHub blocks merging" };
  if (pr.mergeStateStatus === "behind")
    return { bucket: "waiting", reason: "Branch needs updating" };
  if (pr.isDraft)
    return {
      bucket: "drafts",
      reason:
        progress?.status === "current"
          ? "Reviewed current revision"
          : "Review checkpoint unavailable",
    };
  return { bucket: "waiting", reason: "Merge eligibility pending" };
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

/** Exactly one reason string per row, first match wins. */
export function reasonFor(pr: DeckPR, tab?: string): string {
  if (tab === "mine") return ownerPriority(pr).reason;
  if (pr.reviewState === "changes_requested") return "changes requested";
  if (failing(pr)) return "checks failing";
  if (pr.isDraft && hasMergeConflicts(pr)) return "merge conflicts";
  if (pr.reviewRequested) return "review requested";
  if (pending(pr)) return "checks running";
  if (pr.viewerReview === "approved") return "you approved";
  if (pr.viewerReview === "changes_requested") return "you requested changes";
  if (pr.reviewState === "approved") return "approved";
  if (pr.reviewState === "review_required") return "review required";
  return "no review yet";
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
        const bucket = bucketFor(group.anchor, tab, viewer);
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
    .map((def) => ({ ...def, items: itemsByBucket.get(def.id) ?? [] }))
    .filter((bucket) => bucket.items.length > 0);

  const rows: DeckRowRef[] = [];
  for (const bucket of buckets) {
    for (const item of bucket.items) {
      if (item.kind === "pr") {
        rows.push({ pr: item.pr, bucket: bucket.id });
      } else {
        for (const member of item.group.members) {
          rows.push({
            pr: member,
            bucket: bucketFor(member, tab, viewer),
          });
        }
      }
    }
  }

  return { buckets, rows };
}
