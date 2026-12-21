import { ChevronDown, ExternalLink } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { MicroLabel } from "../../../components/ui";
import { Markdown } from "../../../components/Markdown";
import { cx } from "../../../lib/cx";
import { openExternal } from "../../../lib/open";
import { formatRelative } from "../../../lib/time";
import type { ContextEntry, PRDependency, Repo } from "../../../lib/types";

const STATE_LABEL: Record<PRDependency["state"], string> = {
  open: "Open",
  merged: "Merged",
  closed: "Closed",
  unknown: "Unknown",
};

function githubURL(repo: string, number: number): string {
  return `https://github.com/${repo}/pull/${number}`;
}

/**
 * Context as one row: stored harness entries when present, otherwise the PR
 * body fallback. Collapsed by default; expands in place. Direct PR
 * dependencies stay readable under the collapsed row when one is unresolved
 * and gain links, states and add/remove controls when expanded.
 */
export function ContextRow({
  description,
  entries = [],
  dependencies = [],
  repos = [],
  open,
  onToggle,
  onJumpToDependency,
  onAddDependency,
  onRemoveDependency,
  dependencyPending = false,
  dependencyError = null,
}: {
  description: string;
  entries?: ContextEntry[];
  dependencies?: PRDependency[];
  repos?: Repo[];
  open: boolean;
  onToggle: () => void;
  onJumpToDependency?: (dependency: PRDependency) => void;
  onAddDependency?: (input: {
    repo: string;
    number: number;
    rationale: string;
  }) => Promise<boolean> | boolean | void;
  onRemoveDependency?: (dependency: PRDependency) => void;
  dependencyPending?: boolean;
  dependencyError?: string | null;
}) {
  const bodyID = useId();
  const hasEntries = entries.length > 0;
  const hasDescription = description.trim() !== "";
  const unresolved = dependencies.filter(
    (dependency) => dependency.state !== "merged",
  );
  if (!hasEntries && !hasDescription && dependencies.length === 0) return null;

  const sources = uniqueSources(entries);
  const visibleSources = sources.slice(0, 3);
  const extraSources = sources.length - visibleSources.length;
  const preview = hasEntries
    ? (entries[0]?.title ?? "")
    : hasDescription
      ? excerpt(description)
      : (dependencies[0]?.rationale ?? "");
  const rightLabel = hasEntries
    ? `${entries.length} ${entries.length === 1 ? "entry" : "entries"}`
    : hasDescription
      ? "PR body"
      : `${dependencies.length} ${dependencies.length === 1 ? "dependency" : "dependencies"}`;
  const attention = !open ? unresolved[0] : undefined;
  const extraUnresolved = unresolved.length - 1;

  return (
    <div className="shrink-0 border-b border-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={bodyID}
        className={cx(
          "flex h-[39px] w-full items-center gap-2 px-3 text-left transition-colors hover:bg-surface/55",
          open && "bg-surface/30",
        )}
      >
        <ChevronDown
          className={cx(
            "size-4 shrink-0 text-fg-faint transition-transform",
            !open && "-rotate-90",
          )}
          aria-hidden
        />
        <span className="shrink-0 text-meta font-medium text-fg-body">
          Context
        </span>
        {open ? null : (
          <span className="min-w-0 flex-1 truncate text-meta text-fg-faint">
            {preview}
          </span>
        )}
        {hasEntries ? (
          <span className="flex shrink-0 items-center gap-1">
            {visibleSources.map((source) => (
              <span
                key={source}
                className="inline-flex h-4.5 items-center rounded-full border border-line px-1 font-mono text-micro text-fg-muted"
              >
                {source}
              </span>
            ))}
            {extraSources > 0 ? (
              <span className="font-mono text-micro text-fg-faint">
                +{extraSources}
              </span>
            ) : null}
          </span>
        ) : null}
        <span className="shrink-0 font-mono text-micro text-fg-faint">
          {rightLabel}
        </span>
      </button>

      {attention ? (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-line px-3 py-2 text-meta text-fg-muted">
          <span>Waiting on</span>
          <DependencyRef dependency={attention} onJump={onJumpToDependency} />
          {extraUnresolved > 0 ? (
            <span className="font-mono text-micro text-fg-faint">
              · +{extraUnresolved} unresolved
            </span>
          ) : null}
          {attention.rationale ? (
            <span className="min-w-0 truncate text-fg-faint">
              {attention.rationale}
            </span>
          ) : null}
        </div>
      ) : null}

      <div
        id={bodyID}
        hidden={!open}
        className="max-h-[40vh] overflow-y-auto px-3 pb-3 text-ui text-fg-body"
      >
        {hasEntries ? (
          <div className="max-w-[72ch] pt-1">
            {entries.map((entry) => (
              <article
                key={entry.id}
                className="border-b border-line py-2 last:border-b-0"
              >
                <div className="mb-1 flex items-center gap-2">
                  <span className="inline-flex h-4.5 shrink-0 items-center rounded-full border border-line px-1 font-mono text-micro text-fg-muted">
                    {entry.source}
                  </span>
                  <span className="min-w-0 truncate text-meta font-medium text-fg">
                    {entry.title}
                  </span>
                  {entry.url ? (
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => {
                        event.preventDefault();
                        if (entry.url) void openExternal(entry.url);
                      }}
                      className="ml-auto shrink-0 font-mono text-micro text-accent hover:underline"
                    >
                      {linkLabel(entry.url)}
                    </a>
                  ) : null}
                  <span
                    className={cx(
                      "shrink-0 font-mono text-micro text-fg-faint tabular-nums",
                      !entry.url && "ml-auto",
                    )}
                  >
                    {formatRelative(entry.createdAt)}
                  </span>
                </div>
                <div className="text-meta text-fg-muted">
                  <Markdown>{entry.body}</Markdown>
                </div>
              </article>
            ))}
          </div>
        ) : hasDescription ? (
          <div className="max-w-[72ch]">
            <Markdown>{description}</Markdown>
          </div>
        ) : null}

        <DependencyList
          dependencies={dependencies}
          repos={repos}
          onJumpToDependency={onJumpToDependency}
          onAddDependency={onAddDependency}
          onRemoveDependency={onRemoveDependency}
          pending={dependencyPending}
          error={dependencyError}
        />
      </div>
    </div>
  );
}

function DependencyList({
  dependencies,
  repos,
  onJumpToDependency,
  onAddDependency,
  onRemoveDependency,
  pending,
  error,
}: {
  dependencies: PRDependency[];
  repos: Repo[];
  onJumpToDependency?: (dependency: PRDependency) => void;
  onAddDependency?: (input: {
    repo: string;
    number: number;
    rationale: string;
  }) => Promise<boolean> | boolean | void;
  onRemoveDependency?: (dependency: PRDependency) => void;
  pending: boolean;
  error: string | null;
}) {
  const [formRepo, setFormRepo] = useState("");
  const [formNumber, setFormNumber] = useState("");
  const [formRationale, setFormRationale] = useState("");
  const repoNames = repos.map((repo) => `${repo.owner}/${repo.name}`);
  const selectedRepo = formRepo || repoNames[0] || "";
  const number = Number(formNumber);
  const validNumber = Number.isInteger(number) && number > 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onAddDependency || !selectedRepo || !validNumber) return;
    const saved = await onAddDependency({
      repo: selectedRepo,
      number,
      rationale: formRationale,
    });
    if (saved !== false) {
      setFormNumber("");
      setFormRationale("");
    }
  }

  return (
    <section className="mt-2 border-t border-line pt-2">
      <MicroLabel className="text-fg-muted">Dependencies</MicroLabel>
      {dependencies.length === 0 ? (
        <p className="mt-1 text-meta text-fg-faint">No direct dependencies.</p>
      ) : (
        <ul className="mt-1 flex flex-col">
          {dependencies.map((dependency) => (
            <li
              key={`${dependency.repo}#${dependency.number}`}
              className="border-b border-line py-2 last:border-b-0"
            >
              <div className="flex items-center gap-2">
                <DependencyRef
                  dependency={dependency}
                  onJump={onJumpToDependency}
                />
                <span
                  className={cx(
                    "shrink-0 text-micro",
                    dependency.state === "merged"
                      ? "text-accent"
                      : dependency.state === "unknown"
                        ? "text-fg-faint"
                        : "text-fg-muted",
                  )}
                >
                  {STATE_LABEL[dependency.state]}
                </span>
                {dependency.source ? (
                  <span className="inline-flex h-4.5 shrink-0 items-center rounded-full border border-line px-1 font-mono text-micro text-fg-muted">
                    {dependency.source}
                  </span>
                ) : null}
                {onRemoveDependency ? (
                  <button
                    type="button"
                    aria-label={`Remove ${dependency.repo} #${dependency.number}`}
                    disabled={pending}
                    onClick={() => onRemoveDependency(dependency)}
                    className="ml-auto shrink-0 text-meta text-fg-faint transition-colors hover:text-fg disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Remove
                  </button>
                ) : null}
              </div>
              {dependency.rationale ? (
                <p className="mt-1 text-meta text-fg-muted">
                  {dependency.rationale}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {onAddDependency ? (
        <details className="mt-2 text-meta">
          <summary className="cursor-pointer text-fg-muted hover:text-fg">
            Add dependency
          </summary>
          <form onSubmit={(event) => void submit(event)} className="mt-2">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-micro text-fg-faint">
                Tracked repo
                <select
                  value={selectedRepo}
                  onChange={(event) => setFormRepo(event.target.value)}
                  className="h-7 rounded-sm border border-line bg-surface px-2 text-meta text-fg"
                >
                  {repoNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-micro text-fg-faint">
                PR number
                <input
                  type="number"
                  min={1}
                  required
                  placeholder="130"
                  value={formNumber}
                  onChange={(event) => setFormNumber(event.target.value)}
                  className="h-7 w-20 rounded-sm border border-line bg-surface px-2 font-mono text-meta text-fg tabular-nums"
                />
              </label>
              <label className="flex min-w-40 flex-1 flex-col gap-1 text-micro text-fg-faint">
                Rationale (optional)
                <input
                  type="text"
                  value={formRationale}
                  onChange={(event) => setFormRationale(event.target.value)}
                  className="h-7 w-full rounded-sm border border-line bg-surface px-2 text-meta text-fg"
                />
              </label>
              <button
                type="submit"
                disabled={pending || !selectedRepo || !validNumber}
                className="h-7 rounded-sm border border-line px-2 text-meta text-fg-muted transition-colors hover:bg-surface hover:text-fg disabled:cursor-not-allowed disabled:opacity-45"
              >
                Add
              </button>
            </div>
            {error ? (
              <p role="alert" className="mt-1 text-meta text-danger">
                {error}
              </p>
            ) : null}
          </form>
        </details>
      ) : null}
    </section>
  );
}

function DependencyRef({
  dependency,
  onJump,
}: {
  dependency: PRDependency;
  onJump?: (dependency: PRDependency) => void;
}) {
  const label = `${dependency.repo} #${dependency.number}`;
  if (dependency.state === "open" && onJump) {
    return (
      <button
        type="button"
        onClick={() => onJump(dependency)}
        className="font-mono text-accent hover:underline"
      >
        {label}
      </button>
    );
  }
  return (
    <a
      href={githubURL(dependency.repo, dependency.number)}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        event.preventDefault();
        void openExternal(githubURL(dependency.repo, dependency.number));
      }}
      className="inline-flex items-center gap-1 font-mono text-accent hover:underline"
    >
      {label}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

/** First meaningful line of the body, markdown markers stripped. */
function excerpt(description: string): string {
  const line =
    description
      .split("\n")
      .map((candidate) => candidate.trim())
      .find((candidate) => candidate !== "") ?? "";
  return line
    .replace(/^#+\s*/, "")
    .replace(/^[-*>\s]+/, "")
    .slice(0, 160);
}

function linkLabel(raw: string): string {
  try {
    return new URL(raw).hostname;
  } catch {
    return raw;
  }
}

function uniqueSources(entries: ContextEntry[]): string[] {
  const seen = new Set<string>();
  const sources: string[] = [];
  for (const entry of entries) {
    if (seen.has(entry.source)) continue;
    seen.add(entry.source);
    sources.push(entry.source);
  }
  return sources;
}
