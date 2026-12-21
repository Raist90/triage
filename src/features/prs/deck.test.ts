import { describe, expect, test } from "bun:test";
import { makePR } from "../../test/fixtures";
import {
  bucketFor,
  buildDeck,
  deckOrder,
  isDim,
  reasonFor,
  severityFor,
  type DeckPR,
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
    expect(reasonFor(draft, "mine")).toBe("Merge conflicts · Needs first pass");
    expect(reasonFor(draft, "all")).toBe("merge conflicts");
    expect(severityFor(draft)).toBe("blocked");

    const clean = {
      ...draft,
      mergeable: "mergeable" as const,
      mergeStateStatus: "clean" as const,
      reviewState: "none" as const,
    };
    expect(reasonFor(clean, "mine")).toBe("Needs first pass");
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

describe("linked PR groups and dependency blockers", () => {
  const mergeable = {
    reviewState: "none" as const,
    checkStatus: "success" as const,
    mergeable: "mergeable" as const,
    mergeStateStatus: "clean" as const,
  };

  test("an unresolved direct dependency keeps an otherwise ready PR waiting", () => {
    const one = pr(1, {
      ...mergeable,
      dependencies: [{ repo: "acme/api", number: 128, state: "open" }],
    });
    expect(bucketFor(one, "mine", viewer)).toBe("waiting");
    expect(reasonFor(one, "mine")).toBe("Waiting on acme/api #128");

    const two = pr(2, {
      ...mergeable,
      dependencies: [
        { repo: "acme/api", number: 128, state: "open" },
        { repo: "acme/api", number: 129, state: "unknown" },
        { repo: "acme/api", number: 127, state: "merged" },
      ],
    });
    expect(reasonFor(two, "mine")).toBe(
      "Waiting on acme/api #128 · 2 unresolved",
    );

    const cleared = pr(3, {
      ...mergeable,
      dependencies: [{ repo: "acme/api", number: 128, state: "merged" }],
    });
    expect(bucketFor(cleared, "mine", viewer)).toBe("ready");
    expect(reasonFor(cleared, "mine")).toBe("GitHub reports mergeable");
  });

  test("a closed-without-merge dependency stays unresolved", () => {
    const one = pr(1, {
      ...mergeable,
      dependencies: [{ repo: "acme/api", number: 128, state: "closed" }],
    });
    expect(bucketFor(one, "mine", viewer)).toBe("waiting");
    expect(reasonFor(one, "mine")).toBe("Waiting on acme/api #128");
  });

  test("a merged dependency listed first does not hide the unresolved one", () => {
    const one = pr(1, {
      ...mergeable,
      dependencies: [
        { repo: "acme/api", number: 127, state: "merged" },
        { repo: "acme/api", number: 128, state: "open" },
      ],
    });
    expect(bucketFor(one, "mine", viewer)).toBe("waiting");
    expect(reasonFor(one, "mine")).toBe("Waiting on acme/api #128");
  });

  test("dependency wait ignores self links and deduplicates unresolved entries", () => {
    const one = pr(4, {
      ...mergeable,
      dependencies: [
        { repo: "ACME/API", number: 128, state: "open" },
        { repo: "acme/api", number: 128, state: "unknown" },
        { repo: "acme/web", number: 4, state: "open" },
      ],
    });
    expect(reasonFor(one, "mine")).toBe("Waiting on ACME/API #128");

    const selfOnly = pr(5, {
      ...mergeable,
      dependencies: [{ repo: "acme/web", number: 5, state: "open" }],
    });
    expect(bucketFor(selfOnly, "mine", viewer)).toBe("ready");
    expect(reasonFor(selfOnly, "mine")).toBe("GitHub reports mergeable");
  });

  test("dependencies wait only after blockers, first pass and re-review", () => {
    const dependency = [
      { repo: "acme/api", number: 128, state: "open" as const },
    ];
    const blocked = pr(1, {
      ...mergeable,
      reviewState: "changes_requested",
      dependencies: dependency,
    });
    expect(bucketFor(blocked, "mine", viewer)).toBe("blocked");
    expect(reasonFor(blocked, "mine")).toBe("Changes requested");

    const failingChecks = pr(2, {
      ...mergeable,
      checkStatus: "failure",
      dependencies: dependency,
    });
    expect(bucketFor(failingChecks, "mine", viewer)).toBe("blocked");
    expect(reasonFor(failingChecks, "mine")).toBe("Checks failing");

    const firstPass = pr(3, {
      ...mergeable,
      ownerSummary: { progress: { status: "absent" } },
      dependencies: dependency,
    });
    expect(bucketFor(firstPass, "mine", viewer)).toBe("first-pass");
    expect(reasonFor(firstPass, "mine")).toBe("Needs first pass");

    const revised = pr(4, {
      ...mergeable,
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
      dependencies: dependency,
    });
    expect(bucketFor(revised, "mine", viewer)).toBe("re-review");
    expect(reasonFor(revised, "mine")).toBe("New push since your review");
  });

  test("drafts join linked groups in the drafts bucket", () => {
    const parent = pr(130, { repo: "acme/api", ...mergeable });
    const draftChild = pr(129, {
      repo: "acme/api",
      isDraft: true,
      dependencies: [{ repo: "acme/api", number: 130, state: "open" }],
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
    const item = deck.buckets[0].items[0];
    expect(item.kind).toBe("group");
    if (item.kind !== "group") return;
    expect(item.group.members).toHaveLength(2);
    expect(item.group.members.every((member) => member.isDraft)).toBe(true);
  });

  test("a group sits in its anchor's bucket and counts once there", () => {
    const anchor = pr(130, {
      repo: "acme/api",
      ...mergeable,
    });
    const child = pr(129, {
      repo: "acme/api",
      ...mergeable,
      dependencies: [{ repo: "acme/api", number: 130, state: "open" }],
    });
    const deck = buildDeck([anchor, child], "mine", viewer);
    expect(deck.buckets.map((bucket) => bucket.id)).toEqual(["ready"]);
    expect(deck.buckets[0].items).toHaveLength(1);
    const item = deck.buckets[0].items[0];
    expect(item.kind).toBe("group");
    if (item.kind !== "group") return;
    expect(item.group.anchor).toBe(anchor);
    expect(item.group.members).toEqual([anchor, child]);
    expect(item.group.key).toBe("acme/api#129|acme/api#130");
    expect(bucketFor(child, "mine", viewer)).toBe("waiting");
  });

  test("the anchor stays first inside the group even when it is downstream", () => {
    const upstream = pr(1, { repo: "acme/api", ...mergeable });
    const anchor = pr(2, {
      repo: "acme/web",
      ...mergeable,
      reviewState: "changes_requested",
      dependencies: [{ repo: "acme/api", number: 1, state: "open" }],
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
    const first = pr(130, { repo: "acme/api", ...mergeable });
    const second = pr(129, {
      repo: "acme/api",
      ...mergeable,
      dependencies: [{ repo: "acme/api", number: 130, state: "merged" }],
    });
    const third = pr(128, {
      repo: "acme/api",
      ...mergeable,
      dependencies: [{ repo: "acme/api", number: 129, state: "open" }],
    });
    const before = buildDeck([first, second, third], "mine", viewer);
    const beforeItem = before.buckets[0].items[0];
    expect(beforeItem.kind).toBe("group");
    if (beforeItem.kind !== "group") return;

    const after = buildDeck([second, third], "mine", viewer);
    const afterItem = after.buckets[0].items[0];
    expect(afterItem.kind).toBe("group");
    if (afterItem.kind !== "group") return;
    expect(afterItem.group.anchor).toBe(second);
    expect(afterItem.group.key).toBe("acme/api#128|acme/api#129");
    expect(afterItem.group.key).not.toBe(beforeItem.group.key);
    expect(afterItem.group.members).toEqual([second, third]);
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
