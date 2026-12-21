import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { describeError, getRunner, removeRunner, saveRunner } from "../lib/api";
import type { RunnerView } from "../lib/types";
import { Button, IconButton, MicroLabel } from "./ui";

export function RunnerSettings() {
  const runner = useQuery({ queryKey: ["runner"], queryFn: getRunner });
  return (
    <section className="mt-6 text-meta text-fg-muted">
      <MicroLabel>Runner</MicroLabel>
      <p className="my-2">
        Approve only a command you trust. It runs as you without a sandbox and
        can access the network, local files and Git credentials. It can rebase
        and push your PR branch.
      </p>
      {runner.data ? (
        <RunnerForm saved={runner.data} />
      ) : runner.error ? (
        <p className="text-danger">{describeError(runner.error)}</p>
      ) : (
        "Loading…"
      )}
    </section>
  );
}

const field =
  "min-w-0 w-full rounded-sm border border-line bg-surface px-2 py-1 font-mono text-meta text-fg-body";
function RunnerForm({ saved }: { saved: RunnerView }) {
  const client = useQueryClient();
  const [executable, setExecutable] = useState(saved.executable);
  const [args, setArgs] = useState(saved.args.join("\n"));
  const [env, setEnv] = useState(() => rows(saved));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function update(remove: boolean) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let next: RunnerView;
      if (remove) {
        await removeRunner();
        next = { executable: "", args: [], env: [] };
      } else {
        const values = Object.fromEntries(
          env.map(({ name, value }) => [name, value]),
        );
        if (Object.keys(values).length !== env.length)
          throw new Error("Use each environment variable name once.");
        next = await saveRunner({
          executable,
          args: args ? args.split("\n") : [],
          env: values,
        });
      }
      setExecutable(next.executable);
      setArgs(next.args.join("\n"));
      setEnv(rows(next));
      client.setQueryData(["runner"], next);
      void client.invalidateQueries({ queryKey: ["rebase-job"] });
      setMessage(remove ? "Runner removed." : "Runner approved.");
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset
      disabled={busy}
      className="space-y-2"
      onChange={() => {
        setMessage("");
        setError("");
      }}
    >
      {saved.executable && (
        <div>
          Approved command
          <pre className="mt-1 font-mono break-all whitespace-pre-wrap text-fg-body select-text">
            {[saved.executable, ...saved.args].join("\n")}
          </pre>
        </div>
      )}
      <label className="block">
        Executable path
        <input
          className={field}
          value={executable}
          placeholder="/absolute/path/to/runner"
          spellCheck={false}
          onChange={(event) => setExecutable(event.target.value)}
        />
      </label>
      <label className="block">
        Arguments (one per line)
        <textarea
          rows={3}
          className={field}
          value={args}
          spellCheck={false}
          onChange={(event) => setArgs(event.target.value)}
        />
      </label>
      {env.map(({ name, value }, index) => (
        <div key={index} className="flex items-center gap-2">
          <input
            aria-label="Variable name"
            className={field}
            value={name}
            placeholder="NAME"
            spellCheck={false}
            onChange={(event) =>
              setEnv(
                env.map((row, i) =>
                  i === index ? { ...row, name: event.target.value } : row,
                ),
              )
            }
          />
          <input
            type="password"
            autoComplete="new-password"
            aria-label="Variable value"
            className={field}
            value={value}
            placeholder={
              saved.env.includes(name) ? "Saved · empty keeps value" : "Value"
            }
            onChange={(event) =>
              setEnv(
                env.map((row, i) =>
                  i === index ? { ...row, value: event.target.value } : row,
                ),
              )
            }
          />
          <IconButton
            label="Remove variable"
            onClick={() => setEnv(env.filter((_, i) => i !== index))}
          >
            <X className="size-4" />
          </IconButton>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setEnv([...env, { name: "", value: "" }])}>
          <Plus className="size-3.5" />
          Add variable
        </Button>
        <Button
          variant="primary"
          disabled={!executable}
          onClick={() => void update(false)}
        >
          Save and approve
        </Button>
        {saved.executable && (
          <Button variant="danger" onClick={() => void update(true)}>
            Remove runner
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </fieldset>
  );
}

function rows(saved: RunnerView) {
  return saved.env.map((name) => ({ name, value: "" }));
}
