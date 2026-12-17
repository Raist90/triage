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
