import { describe, expect, test } from "bun:test";
import { makePR } from "../../test/fixtures";
import {
  bucketFor,
  buildDeck,
  deckOrder,
  isDim,
  reasonFor,
  reasonStatusFor,
  severityFor,
  type DeckPR,
  type PRReasonKey,
  type PRReasonTone,
} from "./deck";

const viewer = "viewer";

function pr(number: number, overrides: Partial<DeckPR> = {}): DeckPR {
  return {
    ...makePR({
      number,
      author: "viewer",
      repo: "acme/web",
      updatedAt: `2026-06-15T0${number}:00:00Z`,
    }),
    ownerSummary: { progress: { status: "current" } },
    ...overrides,
  };
}

describe("bucketFor", () => {
  test("drafts override every other assignment in every tab", () => {
    const draft = pr(1, {
      isDraft: true,
      reviewState: "changes_requested",
      checkStatus: "failure",
      reviewRequested: true,
    });
    expect(bucketFor(draft, "mine", viewer)).toBe("drafts");
    expect(bucketFor(draft, "review", viewer)).toBe("drafts");
    expect(bucketFor(draft, "all", viewer)).toBe("drafts");
  });

  test("drafts surface review progress and blockers in their own bucket", () => {
    const draft = pr(1, {
      isDraft: true,
      mergeable: "conflicting",
      mergeStateStatus: "draft",
      ownerSummary: { progress: { status: "absent" } },
    });
    expect(bucketFor(draft, "mine", viewer)).toBe("drafts");
    expect(reasonFor(draft, "mine")).toBe("Merge conflicts");
    expect(reasonFor(draft, "all")).toBe("merge conflicts");
    expect(severityFor(draft)).toBe("blocked");

    const clean = {
      ...draft,
      mergeable: "mergeable" as const,
      mergeStateStatus: "clean" as const,
      reviewState: "none" as const,
    };
    expect(reasonFor(clean, "mine")).toBe("");
    expect(
      reasonFor(
        { ...clean, checkStatus: "pending", ownerSummary: undefined },
        "mine",
      ),
    ).toBe("Checks running");
    expect(
      reasonFor(
        { ...clean, ownerSummary: { progress: { status: "current" } } },
        "mine",
      ),
    ).toBe("Reviewed current revision");
  });

  test("mine splits blocked, ready and waiting", () => {
    expect(
      bucketFor(pr(1, { reviewState: "changes_requested" }), "mine", viewer),
    ).toBe("blocked");
    expect(bucketFor(pr(1, { checkStatus: "failure" }), "mine", viewer)).toBe(
      "blocked",
    );
    expect(
      bucketFor(
        pr(1, {
          reviewState: "none",
          checkStatus: "success",
          mergeable: "mergeable",
          mergeStateStatus: "clean",
        }),
        "mine",
        viewer,
      ),
    ).toBe("ready");
    expect(
      bucketFor(
        pr(1, { reviewState: "review_required", checkStatus: "pending" }),
        "mine",
        viewer,
      ),
    ).toBe("waiting");
  });

  test("blocks an otherwise mergeable PR with an unsafe current verdict and no findings", () => {
    const unsafe = pr(1, {
      reviewState: "none",
      checkStatus: "success",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
      ownerSummary: {
        progress: { status: "current" },
        currentReview: { blocking: 0, safeToMerge: false },
      },
    });

    expect(bucketFor(unsafe, "mine", viewer)).toBe("blocked");
    expect(reasonFor(unsafe, "mine")).toBe("Review verdict: unsafe to merge");
    expect(severityFor({ ...unsafe, isDraft: true })).toBe("blocked");
  });

  test("tracks the first pass, new heads, retargets and current blocking findings", () => {
    const first = pr(1, { ownerSummary: { progress: { status: "absent" } } });
    expect(bucketFor(first, "mine", viewer)).toBe("first-pass");
    const updated = pr(2, {
      baseBranch: "main",
      ownerSummary: {
        progress: {
          status: "superseded",
          checkpoint: {
            headSHA: "old",
            baseSHA: "",
            baseBranch: "main",
            reviewedAt: "2026-06-15T12:00:00Z",
          },
        },
      },
    });
    expect(bucketFor(updated, "mine", viewer)).toBe("re-review");
    expect(reasonFor(updated, "mine")).toBe("New push since your review");
    expect(reasonFor({ ...updated, baseBranch: "release" }, "mine")).toBe(
      "Target changed since review",
    );
    const blocking = {
      ...updated,
      ownerSummary: {
        ...updated.ownerSummary!,
        currentReview: { blocking: 1, safeToMerge: false },
      },
    };
    expect(bucketFor(blocking, "mine", viewer)).toBe("blocked");
    expect(reasonFor(blocking, "mine")).toBe(
      "1 blocking finding · New push since your review",
    );
    expect(reasonFor(pr(3, { checkStatus: "pending" }), "mine")).toBe(
      "Checks running",
    );
    expect(reasonFor(pr(4, { reviewState: "review_required" }), "mine")).toBe(
      "Required review pending",
    );
    expect(
      bucketFor(
        pr(5, { reviewState: "approved", checkStatus: "success" }),
        "mine",
        viewer,
      ),
    ).toBe("waiting");
  });

  test("all distinguishes needs, yours and waiting", () => {
    expect(bucketFor(pr(1, { reviewRequested: true }), "all", viewer)).toBe(
      "needs",
    );
    expect(
      bucketFor(pr(1, { reviewState: "changes_requested" }), "all", viewer),
    ).toBe("needs");
    expect(bucketFor(pr(1), "all", viewer)).toBe("yours");
    expect(bucketFor(pr(1, { author: "someone" }), "all", viewer)).toBe(
      "waiting",
    );
  });

  test("compares logins case-insensitively", () => {
    expect(bucketFor(pr(1, { author: "Viewer" }), "all", viewer)).toBe("yours");
  });
});

describe("severityFor / reasonFor / isDim", () => {
  test("severity follows blocking, warn, wait", () => {
    expect(severityFor(pr(1, { checkStatus: "failure" }))).toBe("blocked");
    expect(severityFor(pr(1, { checkStatus: "pending" }))).toBe("warn");
    expect(severityFor(pr(1, { reviewState: "approved" }))).toBe("wait");
  });

  test("reason is the first matching string", () => {
    expect(
      reasonFor(
        pr(1, {
          reviewState: "changes_requested",
          checkStatus: "failure",
          reviewRequested: true,
        }),
      ),
    ).toBe("changes requested");
    expect(reasonFor(pr(1, { reviewRequested: true }))).toBe(
      "review requested",
    );
    expect(reasonFor(pr(1, { viewerReview: "approved" }))).toBe("you approved");
    expect(reasonFor(pr(1))).toBe("review required");
  });

  test("reasonStatusFor carries the icon key and tone for every state", () => {
    const mergeable = {
      reviewState: "none" as const,
      checkStatus: "success" as const,
      mergeable: "mergeable" as const,
      mergeStateStatus: "clean" as const,
      ownerSummary: { progress: { status: "current" as const } },
    };
    const superseded = {
      baseBranch: "main",
      ownerSummary: {
        progress: {
          status: "superseded" as const,
          checkpoint: {
            headSHA: "old",
            baseSHA: "",
            baseBranch: "main",
            reviewedAt: "2026-06-15T12:00:00Z",
          },
        },
      },
    };
    const cases: Array<{
      pr: DeckPR;
      tab: string;
      key: PRReasonKey;
      tone: PRReasonTone;
    }> = [
      {
        pr: pr(1, { ...mergeable, checkStatus: "failure" }),
        tab: "mine",
        key: "checks-failing",
        tone: "danger",
      },
      {
        pr: pr(1, { ...mergeable, mergeable: "conflicting" }),
        tab: "mine",
        key: "merge-conflict",
        tone: "danger",
      },
      {
        pr: pr(1, { ...mergeable, reviewState: "changes_requested" }),
        tab: "mine",
        key: "changes-requested",
        tone: "danger",
      },
      {
        pr: pr(1, { ...mergeable, checkStatus: "pending" }),
        tab: "mine",
        key: "checks-running",
        tone: "warn",
      },
      {
        pr: pr(1, superseded),
        tab: "mine",
        key: "new-push",
        tone: "accent",
      },
      {
        pr: pr(1, { ...superseded, baseBranch: "release" }),
        tab: "mine",
        key: "target-changed",
        tone: "accent",
      },
      {
        pr: pr(1, mergeable),
        tab: "mine",
        key: "ready",
        tone: "accent",
      },
      {
        pr: pr(1, { reviewState: "approved" }),
        tab: "all",
        key: "approved",
        tone: "accent",
      },
      {
        pr: pr(1, { ...mergeable, mergeStateStatus: "blocked" }),
        tab: "mine",
        key: "waiting",
        tone: "muted",
      },
      {
        pr: pr(1, { ownerSummary: { progress: { status: "absent" } } }),
        tab: "mine",
        key: "none",
        tone: "muted",
      },
    ];
    for (const item of cases) {
      const reason = reasonStatusFor(item.pr, item.tab);
      expect(reason.key).toBe(item.key);
      expect(reason.tone).toBe(item.tone);
    }
    const none = reasonStatusFor(
      pr(1, { ownerSummary: { progress: { status: "absent" } } }),
      "mine",
    );
    expect(none.text).toBe("");
  });

  test("the first-pass bucket header reads Unreviewed", () => {
    const first = pr(1, { ownerSummary: { progress: { status: "absent" } } });
    const deck = buildDeck([first], "mine", viewer);
    expect(deck.buckets[0].id).toBe("first-pass");
    expect(deck.buckets[0].label).toBe("Unreviewed");
  });

  test("only waiting buckets dim, and drafts never do", () => {
    expect(isDim(pr(1), "mine", "waiting")).toBe(true);
    expect(isDim(pr(1), "all", "waiting")).toBe(true);
    expect(isDim(pr(1), "mine", "blocked")).toBe(false);
    expect(isDim(pr(1, { isDraft: true }), "mine", "waiting")).toBe(false);
  });
});

describe("deckOrder", () => {
  test("orders by bucket, severity, recency, repo, number", () => {
    const blocked = pr(1, {
      author: "someone",
      reviewState: "changes_requested",
    });
    const warn = pr(2, { author: "someone", checkStatus: "pending" });
    const wait = pr(3, { author: "someone", reviewState: "approved" });
    const ordered = deckOrder([wait, warn, blocked], "all", viewer);
    expect(ordered.map((item) => item.number)).toEqual([1, 2, 3]);
  });

  test("drafts use recency only", () => {
    const older = pr(1, { isDraft: true, updatedAt: "2026-06-15T08:00:00Z" });
    const newer = pr(2, { isDraft: true, updatedAt: "2026-06-15T09:00:00Z" });
    expect(
      deckOrder([older, newer], "mine", viewer).map((item) => item.number),
    ).toEqual([2, 1]);
  });
});

describe("buildDeck", () => {
  test("groups rows into buckets in visual order", () => {
    const ready = pr(2, {
      reviewState: "approved",
      checkStatus: "success",
      mergeable: "mergeable",
      mergeStateStatus: "clean",
    });
    const blocked = pr(3, { reviewState: "changes_requested" });
    const draft = pr(1, { isDraft: true });
    const deck = buildDeck([ready, blocked, draft], "mine", viewer);

    expect(deck.buckets.map((bucket) => bucket.id)).toEqual([
      "blocked",
      "ready",
      "drafts",
    ]);
    expect(deck.buckets[0].items).toEqual([{ kind: "pr", pr: blocked }]);
    expect(deck.buckets[1].items).toEqual([{ kind: "pr", pr: ready }]);
    expect(deck.buckets[2].items).toEqual([{ kind: "pr", pr: draft }]);
  });

  test("the first row stays in its bucket and empty buckets are omitted", () => {
    const needs = pr(1, { author: "someone", reviewRequested: true });
    const waiting = pr(2, { author: "someone" });
    const deck = buildDeck([waiting, needs], "all", viewer);

    expect(deck.buckets.map((bucket) => bucket.id)).toEqual([
      "needs",
      "waiting",
    ]);
    expect(deck.buckets[0].items).toEqual([{ kind: "pr", pr: needs }]);
    expect(deck.buckets[1].items).toEqual([{ kind: "pr", pr: waiting }]);
  });
});

describe("linked PR groups", () => {
  const mergeable = {
    reviewState: "none" as const,
    checkStatus: "success" as const,
    mergeable: "mergeable" as const,
    mergeStateStatus: "clean" as const,
  };

  test("mixed draft groups sit in their ready member's bucket", () => {
    const parent = pr(130, {
      repo: "acme/api",
      branch: "parent-base",
      baseBranch: "main",
      ...mergeable,
    });
    const draftChild = pr(129, {
      repo: "acme/api",
      branch: "parent-child",
      baseBranch: "parent-base",
      isDraft: true,
    });
    const draftParent = pr(131, {
      repo: "acme/api",
      branch: "draft-base",
      baseBranch: "main",
      isDraft: true,
      ...mergeable,
    });
    const child = pr(132, {
      repo: "acme/api",
      branch: "child",
      baseBranch: "draft-base",
      ...mergeable,
    });
    const deck = buildDeck(
      [parent, draftChild, draftParent, child],
      "mine",
      viewer,
    );

    expect(deck.buckets.map((bucket) => bucket.id)).toEqual(["ready"]);
    const ready = deck.buckets[0];
    expect(ready.items).toHaveLength(2);
    expect(ready.count).toBe(4);
    expect(ready.items.every((item) => item.kind === "group")).toBe(true);
    for (const item of ready.items) {
      if (item.kind !== "group") continue;
      expect(item.group.members).toHaveLength(2);
      expect(item.group.members.some((member) => member.isDraft)).toBe(true);
    }
  });

  test("a draft-only linked group sits in the drafts bucket", () => {
    const draftParent = pr(140, {
      repo: "acme/api",
      branch: "draft-base",
      baseBranch: "main",
      isDraft: true,
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const draftChild = pr(141, {
      repo: "acme/api",
      branch: "draft-child",
      baseBranch: "draft-base",
      isDraft: true,
      updatedAt: "2026-06-15T09:00:00Z",
    });
    const deck = buildDeck([draftChild, draftParent], "mine", viewer);

    expect(deck.buckets.map((bucket) => bucket.id)).toEqual(["drafts"]);
    expect(deck.buckets[0].items).toHaveLength(1);
    expect(deck.buckets[0].count).toBe(2);
    const item = deck.buckets[0].items[0];
    expect(item.kind).toBe("group");
    if (item.kind !== "group") return;
    expect(item.group.members).toHaveLength(2);
    expect(item.group.members.every((member) => member.isDraft)).toBe(true);
  });

  test("a group sits in its highest-priority member's bucket and counts every member", () => {
    const parent = pr(130, {
      repo: "acme/api",
      branch: "parent-base",
      baseBranch: "main",
      ...mergeable,
      reviewState: "changes_requested",
    });
    const child = pr(129, {
      repo: "acme/api",
      branch: "parent-child",
      baseBranch: "parent-base",
      ...mergeable,
    });
    const deck = buildDeck([parent, child], "mine", viewer);
    expect(deck.buckets.map((bucket) => bucket.id)).toEqual(["blocked"]);
    expect(deck.buckets[0].items).toHaveLength(1);
    expect(deck.buckets[0].count).toBe(2);
    const item = deck.buckets[0].items[0];
    expect(item.kind).toBe("group");
    if (item.kind !== "group") return;
    expect(item.group.anchor).toBe(child);
    expect(item.group.members).toEqual([child, parent]);
    expect(item.group.key).toBe("acme/api#129|acme/api#130");
  });

  test("the anchor stays first inside the group even when it is downstream", () => {
    const upstream = pr(1, {
      repo: "acme/api",
      branch: "parent-base",
      baseBranch: "main",
      ...mergeable,
    });
    const anchor = pr(2, {
      repo: "acme/api",
      branch: "parent-child",
      baseBranch: "parent-base",
      ...mergeable,
      reviewState: "changes_requested",
    });
    const deck = buildDeck([upstream, anchor], "mine", viewer);
    expect(deck.buckets.map((bucket) => bucket.id)).toEqual(["blocked"]);
    const item = deck.buckets[0].items[0];
    expect(item.kind).toBe("group");
    if (item.kind !== "group") return;
    expect(item.group.anchor).toBe(anchor);
    expect(item.group.members).toEqual([anchor, upstream]);
  });

  test("removing a merged anchor re-anchors and changes the group key", () => {
    const first = pr(130, {
      repo: "acme/api",
      branch: "parent-base",
      baseBranch: "main",
      ...mergeable,
    });
    const second = pr(129, {
      repo: "acme/api",
      branch: "parent-middle",
      baseBranch: "parent-base",
      ...mergeable,
    });
    const third = pr(128, {
      repo: "acme/api",
      branch: "parent-tip",
      baseBranch: "parent-middle",
      ...mergeable,
    });
    const before = buildDeck([first, second, third], "mine", viewer);
    const beforeItem = before.buckets[0].items[0];
    expect(beforeItem.kind).toBe("group");
    if (beforeItem.kind !== "group") return;

    expect(beforeItem.group.members).toEqual([third, second, first]);

    const after = buildDeck([first, second], "mine", viewer);
    const afterItem = after.buckets[0].items[0];
    expect(afterItem.kind).toBe("group");
    if (afterItem.kind !== "group") return;
    expect(afterItem.group.anchor).toBe(second);
    expect(afterItem.group.key).toBe("acme/api#129|acme/api#130");
    expect(afterItem.group.key).not.toBe(beforeItem.group.key);
    expect(afterItem.group.members).toEqual([second, first]);
  });

  test("other tabs stay flat even when rows connect", () => {
    const parent = pr(1, {
      repo: "acme/api",
      branch: "main",
      baseBranch: "main",
    });
    const child = pr(2, {
      repo: "acme/api",
      branch: "child",
      baseBranch: "main",
    });
    const deck = buildDeck([parent, child], "all", viewer);
    expect(
      deck.buckets.every((bucket) =>
        bucket.items.every((item) => item.kind === "pr"),
      ),
    ).toBe(true);
  });
});
