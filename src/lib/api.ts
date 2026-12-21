import { getHandshake } from "./handshake";
import type {
  ArtifactResponse,
  Checkpoint,
  CheckpointStatus,
  Config,
  HealthResponse,
  InvalidateCacheResponse,
  PRCommentsResponse,
  PRDependenciesResponse,
  PRDetailResponse,
  PRDiffResponse,
  PRListResponse,
  ReviewDelta,
  Revision,
  ReviewDraftResponse,
  ReviewEvent,
} from "./types";

/** The only module that calls `fetch`. */
class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "DELETE";
  /** JSON request body; sent as `application/json`. */
  body?: unknown;
  /** `/health` is the one route that does not require the bearer token. */
  auth?: boolean;
};

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/health", { auth: false });
}

export function getConfig(): Promise<Config> {
  return request<Config>("/config");
}

export function invalidateCache(): Promise<InvalidateCacheResponse> {
  return request<InvalidateCacheResponse>("/cache/invalidate", {
    method: "POST",
  });
}

export function clearArtifacts(): Promise<{ cleared: number }> {
  return request<{ cleared: number }>("/artifacts/clear", { method: "POST" });
}

export function clearWorktrees(): Promise<{ cleared: number }> {
  return request<{ cleared: number }>("/worktrees/clear", { method: "POST" });
}

type PRListOptions = {
  tab: string;
  /** `owner/name`, or null for every tracked repo. */
  repo: string | null;
  /** Bypass the server cache read for a manual refresh. */
  refresh?: boolean;
};

export function getPRs({
  tab,
  repo,
  refresh = false,
}: PRListOptions): Promise<PRListResponse> {
  const params = new URLSearchParams({ tab });
  if (repo) params.set("repo", repo);
  if (refresh) params.set("refresh", "1");
  return request<PRListResponse>(`/prs?${params.toString()}`);
}

type PROptions = {
  /** `owner/name`. */
  repo: string;
  number: number;
};

export function getPR({
  repo,
  number,
  refresh = false,
}: PROptions & { refresh?: boolean }): Promise<PRDetailResponse> {
  const params = refresh ? "?refresh=1" : "";
  return request<PRDetailResponse>(`${prPath(repo, number)}${params}`);
}

export function getPRDiff({
  repo,
  number,
  refresh = false,
}: PROptions & { refresh?: boolean }): Promise<PRDiffResponse> {
  const params = refresh ? "?refresh=1" : "";
  return request<PRDiffResponse>(`${prPath(repo, number)}/diff${params}`);
}

export function saveReviewCheckpoint({
  repo,
  number,
  revision,
}: PROptions & { revision: Revision }): Promise<Checkpoint> {
  return request<Checkpoint>(`${prPath(repo, number)}/checkpoint`, {
    method: "POST",
    body: revision,
  });
}

export function deleteReviewCheckpoint({
  repo,
  number,
  revision,
}: PROptions & { revision: Revision }): Promise<CheckpointStatus> {
  return request<CheckpointStatus>(`${prPath(repo, number)}/checkpoint`, {
    method: "DELETE",
    body: revision,
  });
}

export function getReviewDelta({
  repo,
  number,
  from,
  to,
}: PROptions & { from: string; to: string }): Promise<ReviewDelta> {
  const params = new URLSearchParams({ from, to });
  return request<ReviewDelta>(
    `${prPath(repo, number)}/checkpoint/diff?${params}`,
  );
}

type SubmitReviewOptions = PROptions & {
  event: ReviewEvent;
  body?: string;
};

/** Post one review. Approved needs no body; the other events require one. */
export function submitReview({
  repo,
  number,
  event,
  body,
}: SubmitReviewOptions): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`${prPath(repo, number)}/review`, {
    method: "POST",
    body: { event, body: body ?? "" },
  });
}

type SetPRDraftOptions = PROptions & {
  draft: boolean;
};

/** Toggle a PR between draft and ready for review. Author only. */
export function setPRDraft({
  repo,
  number,
  draft,
}: SetPRDraftOptions): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`${prPath(repo, number)}/draft`, {
    method: "POST",
    body: { draft },
  });
}

type MergePROptions = PROptions & {
  /** Head SHA the user reviewed; GitHub rejects the merge if it moved. */
  sha: string;
};

/** Squash merge an open PR. GitHub enforces merge permissions and checks. */
export function mergePR({
  repo,
  number,
  sha,
}: MergePROptions): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`${prPath(repo, number)}/merge`, {
    method: "POST",
    body: { method: "squash", sha },
  });
}

/** Close an open PR without merging it. Author only, enforced by GitHub. */
export function closePR({ repo, number }: PROptions): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`${prPath(repo, number)}/close`, {
    method: "POST",
  });
}

type AddPRDependencyOptions = PROptions & {
  targetRepo: string;
  targetNumber: number;
  rationale?: string;
  source?: string;
};

/** Record that this PR depends on an upstream PR. Owner links only; no merge. */
export function addPRDependency({
  repo,
  number,
  targetRepo,
  targetNumber,
  rationale,
  source,
}: AddPRDependencyOptions): Promise<PRDependenciesResponse> {
  return request<PRDependenciesResponse>(
    `${prPath(repo, number)}/dependencies`,
    {
      method: "POST",
      body: {
        repo: targetRepo,
        number: targetNumber,
        rationale: rationale ?? "",
        source: source ?? "",
      },
    },
  );
}

type RemovePRDependencyOptions = PROptions & {
  targetRepo: string;
  targetNumber: number;
};

/** Remove one recorded direct upstream dependency from this PR. */
export function removePRDependency({
  repo,
  number,
  targetRepo,
  targetNumber,
}: RemovePRDependencyOptions): Promise<PRDependenciesResponse> {
  const [owner, name] = targetRepo.split("/");
  if (!owner || !name) {
    throw new ApiError("bad_request", "Invalid upstream repo", 0);
  }
  return request<PRDependenciesResponse>(
    `${prPath(repo, number)}/dependencies/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${targetNumber}`,
    { method: "DELETE" },
  );
}

export function getPRComments({
  repo,
  number,
  refresh = false,
}: PROptions & { refresh?: boolean }): Promise<PRCommentsResponse> {
  const params = refresh ? "?refresh=1" : "";
  return request<PRCommentsResponse>(
    `${prPath(repo, number)}/comments${params}`,
  );
}

export type SubmitCommentOptions = PROptions & {
  body: string;
  path: string;
  line: number;
  side: "RIGHT" | "LEFT";
  commitId: string;
};

/** Post one inline review comment. Works on the author's own PR. */
export function submitPRComment({
  repo,
  number,
  body,
  path,
  line,
  side,
  commitId,
}: SubmitCommentOptions): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`${prPath(repo, number)}/comments`, {
    method: "POST",
    body: { body, path, line, side, commitId },
  });
}

/** Delete one inline review comment. GitHub rejects other authors' comments. */
export function deletePRComment({
  repo,
  number,
  commentID,
}: PROptions & { commentID: number }): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `${prPath(repo, number)}/comments/${commentID}`,
    { method: "DELETE" },
  );
}

/**
 * Turn a review's findings into one pending review on GitHub. GitHub keeps the
 * draft private until the review is submitted. `replace` discards a draft
 * Triage created before recreating it, as one server-side operation.
 */
export function publishReviewDraft({
  repo,
  number,
  replace = false,
}: PROptions & {
  replace?: boolean;
}): Promise<ReviewDraftResponse> {
  return request<ReviewDraftResponse>(`${prPath(repo, number)}/review/draft`, {
    method: "POST",
    body: { replace },
  });
}

/** Delete the viewer's pending review on GitHub. */
export function discardReviewDraft({
  repo,
  number,
}: PROptions): Promise<{ cleared: number }> {
  return request<{ cleared: number }>(`${prPath(repo, number)}/review/draft`, {
    method: "DELETE",
  });
}

export function getArtifact({
  repo,
  number,
  kind,
  refresh = false,
}: PROptions & {
  kind: "review" | "explain";
  refresh?: boolean;
}): Promise<ArtifactResponse> {
  const query = refresh ? "?refresh=1" : "";
  return request<ArtifactResponse>(
    `${prPath(repo, number)}/artifacts/${kind}${query}`,
  );
}

function prPath(repo: string, number: number): string {
  const [owner, name] = repo.split("/");
  if (!owner || !name) {
    throw new ApiError("bad_request", "Invalid pull request repo", 0);
  }
  return `/pr/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${number}`;
}

/** Human-readable message for anything thrown by `request`. */
export function isConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Unexpected error";
}

async function request<T>(
  path: string,
  { method = "GET", body, auth = true }: RequestOptions = {},
): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });

  let base: string;
  try {
    const handshake = await getHandshake();
    if (auth) headers.set("Authorization", `Bearer ${handshake.token}`);
    // Loopback in both dev and prod; the Go server allows the webview origins.
    base = `http://127.0.0.1:${handshake.port}`;
  } catch (error) {
    throw new ApiError(
      "handshake_failed",
      error instanceof Error
        ? error.message
        : "The Triage server handshake is unavailable",
      0,
    );
  }

  let response: Response;
  try {
    if (body !== undefined) headers.set("Content-Type", "application/json");
    response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("network_error", "Cannot reach the Triage server", 0);
  }

  const responseBody = await readBody(response);
  if (!response.ok) {
    const envelope = errorEnvelope(responseBody);
    throw new ApiError(
      envelope?.code ?? "request_failed",
      envelope?.message ?? `Request failed (HTTP ${response.status})`,
      response.status,
    );
  }
  if (responseBody === undefined) {
    throw new ApiError(
      "invalid_response",
      "The Triage server returned an empty response",
      response.status,
    );
  }

  return responseBody as T;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === "") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function errorEnvelope(
  body: unknown,
): { code?: string; message?: string } | null {
  if (!isRecord(body) || !isRecord(body.error)) return null;
  const { code, message } = body.error;
  return {
    code: typeof code === "string" ? code : undefined,
    message: typeof message === "string" ? message : undefined,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
