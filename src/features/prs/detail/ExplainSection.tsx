import { Markdown } from "../../../components/Markdown";
import { Button } from "../../../components/ui";
import type { ActionArtifact } from "../../../lib/types";
import { artifactProvenance } from "./artifact";

/** Explain as a read-only bar section populated by the user's harness. */
export function ExplainSection({
  artifact,
  stale,
  loading,
  error,
  onRetry,
}: {
  artifact: ActionArtifact | undefined;
  stale: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const provenance = artifactProvenance(artifact);

  return (
    <section aria-label="Explain">
      <div className="mb-2 flex items-baseline gap-2">
        <span className="text-micro font-medium tracking-[0.08em] text-fg-faint uppercase">
          Explain
        </span>
        {provenance ? (
          <span className="ml-auto min-w-0 shrink-0 truncate font-mono text-micro text-fg-faint">
            {provenance}
          </span>
        ) : null}
      </div>

      {artifact ? (
        <div className="text-meta text-fg-muted">
          {stale ? (
            <p className="mb-2 text-fg-faint">
              This answer is from an older commit.
            </p>
          ) : null}
          <Markdown>{artifact.markdown}</Markdown>
        </div>
      ) : loading ? (
        <p className="text-meta leading-4.5 text-fg-faint">
          Loading explanation…
        </p>
      ) : error ? (
        <div role="alert" className="flex flex-col gap-1">
          <p className="text-meta leading-4.5 text-fg-faint">
            Can’t load this explanation. {error}
          </p>
          <Button variant="outline" className="self-start" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : (
        <p className="text-meta leading-4.5 text-fg-faint">
          No explanation on this commit yet. Ask your harness to publish one to
          Triage.
        </p>
      )}
    </section>
  );
}
