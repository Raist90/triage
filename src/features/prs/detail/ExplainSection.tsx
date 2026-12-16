import { Markdown } from "../../../components/Markdown";
import { formatRelative } from "../../../lib/time";
import type { ActionArtifact } from "../../../lib/types";

/** Explain as a read-only bar section populated by the user's harness. */
export function ExplainSection({
  artifact,
  stale,
}: {
  artifact: ActionArtifact | undefined;
  stale: boolean;
}) {
  const provenance =
    artifact?.origin === "mcp"
      ? [
          "via MCP",
          ...(artifact.signature ? [artifact.signature] : []),
          formatRelative(artifact.createdAt),
        ].join(" · ")
      : artifact
        ? [artifact.model, formatRelative(artifact.createdAt)]
            .filter(Boolean)
            .join(" · ")
        : "via MCP";

  return (
    <section aria-label="Explain">
      <div className="mb-2 flex items-baseline gap-2">
        <span className="text-micro font-medium tracking-[0.08em] text-fg-faint uppercase">
          Explain
        </span>
        <span className="ml-auto min-w-0 shrink-0 truncate font-mono text-micro text-fg-faint">
          {provenance}
        </span>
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
      ) : (
        <p className="text-meta leading-4.5 text-fg-faint">
          No explanation on this commit yet. Ask your harness to publish one to
          Triage.
        </p>
      )}
    </section>
  );
}
