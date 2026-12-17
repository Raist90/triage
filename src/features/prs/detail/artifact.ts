import { formatRelative } from "../../../lib/time";
import type { ActionArtifact } from "../../../lib/types";

/** An artifact is stale when the server says so or its SHA differs from the
 * loaded PR head. */
export function isArtifactStale(
  artifact: ActionArtifact | undefined,
  stale: boolean,
  headSHA: string | undefined,
): boolean {
  return Boolean(artifact && (stale || (headSHA && artifact.sha !== headSHA)));
}

/** Display-only provenance for the review bar: origin, signature and time. */
export function artifactProvenance(
  artifact: ActionArtifact | undefined,
): string {
  if (!artifact) return "via MCP";
  const parts =
    artifact.origin === "mcp"
      ? ["via MCP", artifact.signature ?? ""]
      : [artifact.model];
  return [...parts, formatRelative(artifact.createdAt)]
    .filter(Boolean)
    .join(" · ");
}
