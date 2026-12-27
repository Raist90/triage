// The server contract lives in Go (`backend/internal/api`) and is generated
// into `src/lib/generated` by `make api`. This module is the app-facing facade:
// it keeps the names the app already imports and holds the few shapes OpenAPI
// cannot express.
//
// Never hand-write a response shape here. Change the Go type, then run
// `make api`.

import type { Finding, Pr, TabConfig, TriageArtifactState } from "./generated";

export type {
  Artifact as ActionArtifact,
  ArtifactResponse,
  ClearedResponse as InvalidateCacheResponse,
  Checkpoint,
  CheckpointStatus,
  Comment,
  CommentsResponse as PRCommentsResponse,
  ConfigResponse as Config,
  Entry as ContextEntry,
  File as DiffFile,
  Finding as ReviewFinding,
  Hunk as DiffHunk,
  InlineComment,
  Line as DiffLine,
  LinkedPr as LinkedPR,
  OwnerSummary,
  PrListResponse as PRListResponse,
  OkResponse as HealthResponse,
  Pr as PR,
  PrDetailResponse as PRDetailResponse,
  PublishDraftResponse as ReviewDraftResponse,
  Response as PRDiffResponse,
  Review as ReviewDocument,
  ReviewDelta,
  Span as DiffSpan,
  TabConfig as Tab,
  TriageArtifactState,
  Walkthrough,
  WalkthroughStep,
} from "./generated";

export type PRTabID = TabConfig["id"];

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

export type ArtifactStatus = TriageArtifactState["review"];

/** File categories classified by the Go side and used by the diff filters. */
export type DiffFileKind = "test" | "docs" | "generated";

export type ReviewSeverity = Finding["severity"];

/** Review actions accepted by the server. */
export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";

/** Finding index priority within a security tier. */
export const REVIEW_SEVERITY_ORDER: ReviewSeverity[] = [
  "blocking",
  "warning",
  "nitpick",
  "praise",
];

export type ReviewCategory = Finding["category"];
