// The server contract lives in Go (`backend/internal/api`) and is generated
// into `src/lib/generated` by `make api`. This module is the app-facing facade:
// it keeps the names the app already imports and holds the few shapes OpenAPI
// cannot express.
//
// Never hand-write a response shape here. Change the Go type, then run
// `make api`.

import type { Finding, Pr } from "./generated";

export type {
  Artifact as ActionArtifact,
  ArtifactResponse,
  ClearedResponse as InvalidateCacheResponse,
  Checkpoint,
  CheckpointStatus,
  Comment,
  CommentsResponse as PRCommentsResponse,
  Complexity,
  ConfigResponse as Config,
  Entry as ContextEntry,
  File as DiffFile,
  Finding as ReviewFinding,
  Hunk as DiffHunk,
  InlineComment,
  Line as DiffLine,
  OwnerSummary,
  PrListResponse as PRListResponse,
  OkResponse as HealthResponse,
  Pr as PR,
  DependencyListResponse as PRDependenciesResponse,
  PrDependency as PRDependency,
  PrDetailResponse as PRDetailResponse,
  PrListDependency as PRListDependency,
  PublishDraftResponse as ReviewDraftResponse,
  RepoView,
  Response as PRDiffResponse,
  Review as ReviewDocument,
  ReviewDelta,
  Revision,
  SemanticChange,
  Span as DiffSpan,
  TabConfig as Tab,
  Walkthrough,
  WalkthroughStep,
} from "./generated";

/** Handshake payload written by `triage-server` and read by the shell. */
export type Handshake = {
  port: number;
  token: string;
};

/** One tracked repository, as the config file names it. */
export type Repo = {
  owner: string;
  name: string;
};

export type CheckState = Pr["checkStatus"];

export type ReviewState = Pr["reviewState"];

/** File categories classified by the Go side and used by the diff filters. */
export type DiffFileKind = "test" | "docs" | "generated";

export type ReviewSeverity = Finding["severity"];

/** Review actions accepted by the server. */
export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";

/** Page order for severity groups and verdict counts. */
export const REVIEW_SEVERITY_ORDER: ReviewSeverity[] = [
  "blocking",
  "warning",
  "nitpick",
  "praise",
];

export type ReviewCategory = Finding["category"];

/** Display and schema order for category tags, counts and security grouping. */
export const REVIEW_CATEGORY_ORDER: ReviewCategory[] = [
  "security",
  "correctness",
  "design",
  "architecture",
  "conventions",
  "tests",
];
