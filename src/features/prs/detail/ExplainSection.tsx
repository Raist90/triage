import { BrandMark } from "../../../components/BrandMark";
import { Markdown } from "../../../components/Markdown";
import { Button } from "../../../components/ui";
import type { ActionArtifact } from "../../../lib/types";
import { artifactProvenance } from "./artifact";

import { Disclosure } from "./Disclosure";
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
    <Disclosure
      label="Explain"
      icon={<BrandMark className="size-4.5 shrink-0 text-fg-muted" />}
      reading
      meta={provenance}
    >
      <div className="explain-copy reading-panel p-5 max-[541px]:p-3">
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
            No explanation yet. Ask your harness to publish one to Triage.
          </p>
        )}
      </div>
    </Disclosure>
  );
}
