import { describe, expect, test } from "bun:test";
import type {
  InlineComment,
  ReviewDocument,
  ReviewFinding,
} from "../../../lib/types";
import {
  activeFindings,
  dismissedFindings,
  effectiveVerdict,
  liveFindingComment,
  publishableFindings,
  publishedFindingTitle,
} from "./reviewState";

function makeFinding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    id: "F1",
    anchored: true,
    category: "correctness",
    claim: "claim",
    file: "src/app.ts",
    line: 2,
    severity: "warning",
    title: "title",
    ...overrides,
  };
}

describe("reviewState", () => {
  test("splits active and dismissed findings", () => {
    const findings = [
      makeFinding({ id: "F1" }),
      makeFinding({ id: "F2", dismissed: true }),
      makeFinding({ id: "F3", dismissed: true }),
    ];
    expect(activeFindings(findings).map((finding) => finding.id)).toEqual([
      "F1",
    ]);
    expect(dismissedFindings(findings).map((finding) => finding.id)).toEqual([
      "F2",
      "F3",
    ]);
  });

  test("effectiveVerdict mirrors the server rule", () => {
    const unsafe: ReviewDocument["verdict"] = {
      safeToMerge: false,
      summary: "Needs work.",
    };
    const safe: ReviewDocument["verdict"] = {
      safeToMerge: true,
      summary: "Safe.",
    };
    const cases: Array<{
      name: string;
      review: ReviewDocument;
      want: ReviewDocument["verdict"];
    }> = [
      {
        name: "no dismissed findings keeps the stored verdict",
        review: {
          verdict: unsafe,
          findings: [makeFinding({ severity: "blocking" })],
        },
        want: unsafe,
      },
      {
        name: "a dismissed blocking finding with active warnings clears the verdict",
        review: {
          verdict: unsafe,
          findings: [
            makeFinding({ id: "F1", severity: "blocking", dismissed: true }),
            makeFinding({ id: "F2", severity: "warning" }),
          ],
        },
        want: { safeToMerge: true, summary: "Needs work." },
      },
      {
        name: "one active blocking finding left keeps the verdict unsafe",
        review: {
          verdict: unsafe,
          findings: [
            makeFinding({ id: "F1", severity: "blocking", dismissed: true }),
            makeFinding({ id: "F2", severity: "blocking" }),
          ],
        },
        want: unsafe,
      },
      {
        name: "a dismissed warning does not clear the verdict",
        review: {
          verdict: unsafe,
          findings: [
            makeFinding({ id: "F1", severity: "warning", dismissed: true }),
            makeFinding({ id: "F2", severity: "blocking" }),
          ],
        },
        want: unsafe,
      },
      {
        name: "an already safe stored verdict is unchanged",
        review: {
          verdict: safe,
          findings: [makeFinding({ severity: "warning", dismissed: true })],
        },
        want: safe,
      },
      {
        name: "overridden survives a dismissal-cleared verdict",
        review: {
          verdict: {
            safeToMerge: false,
            summary: "Server said safe.",
            overridden: true,
          },
          findings: [makeFinding({ severity: "blocking", dismissed: true })],
        },
        want: {
          safeToMerge: true,
          summary: "Server said safe.",
          overridden: true,
        },
      },
    ];

    for (const tc of cases) {
      const stored = { ...tc.review.verdict };
      expect(effectiveVerdict(tc.review)).toEqual(tc.want);
      // The stored verdict must not be mutated.
      expect(tc.review.verdict).toEqual(stored);
    }
  });

  test("publishableFindings skips dismissed and praise findings", () => {
    const findings = [
      makeFinding({ id: "F1" }),
      makeFinding({ id: "F2", dismissed: true }),
      makeFinding({ id: "F3", severity: "praise" }),
      makeFinding({ id: "F4", severity: "blocking", dismissed: true }),
    ];
    expect(publishableFindings(findings).map((finding) => finding.id)).toEqual([
      "F1",
    ]);
  });

  test("liveFindingComment ignores outdated comments and other findings", () => {
    const comments: InlineComment[] = [
      {
        id: 1,
        author: "maya",
        body: "old",
        commitID: "abc",
        createdAt: "2026-06-15T10:00:00Z",
        path: "src/app.ts",
        findingID: "F1",
        outdated: true,
      },
      {
        id: 2,
        author: "maya",
        body: "live",
        commitID: "abc",
        createdAt: "2026-06-15T10:00:00Z",
        path: "src/app.ts",
        findingID: "F2",
      },
    ];
    expect(liveFindingComment(comments, "F1")).toBeUndefined();
    expect(liveFindingComment(comments, "F2")?.id).toBe(2);
    expect(liveFindingComment(comments, "F3")).toBeUndefined();
    expect(
      publishedFindingTitle({
        id: 3,
        author: "maya",
        body: "body",
        commitID: "abc",
        createdAt: "2026-06-15T10:00:00Z",
        path: "src/app.ts",
      }),
    ).toBe("Already published in an inline comment by @maya");
    expect(
      publishedFindingTitle({
        id: 4,
        author: "viewer",
        body: "body",
        commitID: "abc",
        createdAt: "2026-06-15T10:00:00Z",
        path: "src/app.ts",
        pending: true,
      }),
    ).toBe("Already in a pending review draft on GitHub");
  });
});
