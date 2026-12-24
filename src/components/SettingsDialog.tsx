import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  clearArtifacts,
  clearWorktrees,
  describeError,
  invalidateCache,
} from "../lib/api";
import {
  writeSemanticDiff,
  useSemanticDiff,
} from "../features/prs/diff/semanticDiffFlag";
import {
  readLinkedPRsFlag,
  writeLinkedPRsFlag,
} from "../features/prs/linked/linkedPRsFlag";
import type { Config } from "../lib/types";
import { BrandMark } from "./BrandMark";
import { Button, MicroLabel } from "./ui";

export function SettingsDialog({
  open,
  config,
  onClose,
}: {
  open: boolean;
  config: Config | undefined;
  onClose: () => void;
}) {
  const semanticDiff = useSemanticDiff();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<"cache" | "artifacts" | "worktrees" | null>(
    null,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [semanticDiffSaveFailed, setSemanticDiffSaveFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function refreshCache() {
    setBusy("cache");
    setError(null);
    setMessage(null);
    try {
      const result = await invalidateCache();
      // Clearing the server cache must reach the screen too; otherwise every
      // mounted query keeps rendering the responses just deleted.
      await queryClient.invalidateQueries();
      setMessage(
        `Cleared ${result.cleared} cached response${result.cleared === 1 ? "" : "s"}.`,
      );
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(null);
    }
  }

  async function clearStoredArtifacts() {
    setBusy("artifacts");
    setError(null);
    setMessage(null);
    try {
      const result = await clearArtifacts();
      await queryClient.invalidateQueries({ queryKey: ["pr-artifact"] });
      setMessage(
        `Cleared ${result.cleared} artifact${result.cleared === 1 ? "" : "s"}.`,
      );
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(null);
    }
  }

  // Worktrees are disposable by definition, so this has no confirmation step.
  async function clearDisposableWorktrees() {
    setBusy("worktrees");
    setError(null);
    setMessage(null);
    try {
      const result = await clearWorktrees();
      setMessage(
        `Cleared ${result.cleared} worktree${result.cleared === 1 ? "" : "s"}.`,
      );
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(null);
    }
  }

  const repos = config?.repos ?? [];
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="flex max-h-full w-full max-w-md surface-in flex-col overflow-hidden rounded-md elevated"
      >
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pr-1 pl-4">
          <div className="flex items-center gap-2">
            <BrandMark className="size-4 text-fg" />
            <h2 id="settings-title" className="text-ui font-medium text-fg">
              Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-sm text-fg-faint transition-colors hover:bg-surface hover:text-fg"
            aria-label="Close settings"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <section>
            <MicroLabel>Configuration</MicroLabel>
            <p className="mt-2 text-meta text-fg-muted">
              Repositories and Linear teams come from this file. Edit it and
              restart Triage to apply changes.
            </p>
            <p className="mt-2 rounded-sm border border-line bg-surface px-3 py-2 font-mono text-meta break-all text-fg-body select-all">
              {config?.configPath ?? "…"}
            </p>
            {config?.configError ? (
              <p className="mt-2 text-meta text-danger">{config.configError}</p>
            ) : null}
          </section>

          <section className="mt-6">
            <MicroLabel>Repositories</MicroLabel>
            {repos.length === 0 ? (
              <p className="mt-2 text-meta text-fg-faint">
                No repositories configured.
              </p>
            ) : (
              <div className="mt-2 rounded-sm border border-line">
                {repos.map((repo) => (
                  <div
                    key={`${repo.owner}/${repo.name}`}
                    className="border-b border-line px-3 py-2 last:border-b-0"
                  >
                    <span className="truncate font-mono text-meta text-fg-body">
                      {repo.owner}/{repo.name}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="mt-6">
            <label className="flex items-center gap-2 text-ui text-fg">
              <input
                type="checkbox"
                className="size-4 accent-accent"
                defaultChecked={readLinkedPRsFlag()}
                onChange={(event) => {
                  const input = event.currentTarget;
                  try {
                    writeLinkedPRsFlag(input.checked);
                    setError(null);
                  } catch {
                    input.checked = !input.checked;
                    setError("Couldn’t save the Linked PRs setting.");
                  }
                }}
                aria-describedby="linked-prs-scope"
              />
              Linked PRs in My PRs
            </label>
            <p id="linked-prs-scope" className="mt-2 text-meta text-fg-muted">
              Shows the → #N target label in My PRs. Takes effect on the next
              tab or repo switch.
            </p>
          </section>

          <section className="mt-6">
            <MicroLabel>Experimental</MicroLabel>
            <label className="mt-2 flex items-center gap-2 text-ui text-fg">
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={semanticDiff}
                onChange={(event) => {
                  const input = event.currentTarget;
                  try {
                    writeSemanticDiff(input.checked);
                    setSemanticDiffSaveFailed(false);
                  } catch {
                    input.checked = semanticDiff;
                    setSemanticDiffSaveFailed(true);
                  }
                }}
                aria-describedby="semantic-diff-scope"
              />
              Semantic diff
            </label>
            <p
              id="semantic-diff-scope"
              className="mt-2 text-meta text-fg-muted"
            >
              Uses the installed sem CLI to annotate changes to functions and
              other code entities.
            </p>
            {semanticDiffSaveFailed ? (
              <p role="alert" className="mt-2 text-meta text-danger">
                Couldn’t save the Semantic diff setting.
              </p>
            ) : null}
          </section>

          <section className="mt-6">
            <MicroLabel>Data</MicroLabel>
            <p className="mt-2 text-meta text-fg-muted">
              Provider responses are cached aggressively. Refresh clears them
              and every visible query.
            </p>
            <div className="mt-2">
              <Button
                variant="outline"
                onClick={() => void refreshCache()}
                disabled={busy !== null}
              >
                <RefreshCw
                  className={`size-3.5 ${busy === "cache" ? "animate-spin" : ""}`}
                  aria-hidden
                />
                {busy === "cache" ? "Refreshing…" : "Refresh data"}
              </Button>
            </div>
          </section>

          <section className="mt-6">
            <MicroLabel>Reset</MicroLabel>
            <p className="mt-2 text-meta text-fg-muted">
              Remove generated review answers and disposable checkouts. Cached
              responses and source clones are untouched.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant="danger"
                onClick={() => void clearStoredArtifacts()}
                disabled={busy !== null}
              >
                <Trash2 className="size-3.5" aria-hidden />
                {busy === "artifacts" ? "Clearing…" : "Clear artifacts"}
              </Button>
              <Button
                variant="danger"
                onClick={() => void clearDisposableWorktrees()}
                disabled={busy !== null}
              >
                <Trash2 className="size-3.5" aria-hidden />
                {busy === "worktrees" ? "Clearing…" : "Clear worktrees"}
              </Button>
            </div>
          </section>

          {message ? (
            <p className="mt-3 text-meta text-fg-faint">{message}</p>
          ) : null}
          {error ? <p className="mt-3 text-meta text-danger">{error}</p> : null}
        </div>
      </div>
    </div>
  );
}
