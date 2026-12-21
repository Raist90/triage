import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import type { RunnerConfig } from "../lib/types";
import * as actualApi from "../lib/api";
import { makeConfig } from "../test/fixtures";
import { renderWithQuery } from "../test/render";

const invalidateCache = mock(async () => ({ cleared: 2 }));
const clearArtifacts = mock(async () => ({ cleared: 3 }));
const clearWorktrees = mock(async () => ({ cleared: 1 }));

const getRunner = mock(async () => ({
  executable: "/bin/cli",
  args: ["exec"],
  env: ["MODEL_KEY"],
}));
const saveRunner = mock(async ({ executable, args, env }: RunnerConfig) => ({
  executable,
  args,
  env: Object.keys(env),
}));
const removeRunner = mock(async () => {});
mock.module("../lib/api", () => ({
  ...actualApi,
  getRunner,
  saveRunner,
  removeRunner,
  invalidateCache,
  clearArtifacts,
  clearWorktrees,
}));

const { SettingsDialog } = await import("./SettingsDialog");

beforeEach(() => {
  invalidateCache.mockClear();
  clearArtifacts.mockClear();
  clearWorktrees.mockClear();
  invalidateCache.mockImplementation(async () => ({ cleared: 2 }));
  clearArtifacts.mockImplementation(async () => ({ cleared: 3 }));
  clearWorktrees.mockImplementation(async () => ({ cleared: 1 }));
});

afterAll(() => {
  mock.module("../lib/api", () => actualApi);
});

function renderDialog(onClose = () => {}) {
  return renderWithQuery(
    <SettingsDialog open config={makeConfig()} onClose={onClose} />,
  );
}

describe("SettingsDialog", () => {
  test("approves literal arguments and clears entered values after saving", async () => {
    const { client } = renderDialog();
    const invalidate = mock(client.invalidateQueries.bind(client));
    client.invalidateQueries = invalidate;
    const value =
      await screen.findByLabelText<HTMLInputElement>("Variable value");
    expect(value.type).toBe("password");
    expect(value.value).toBe("");
    expect(screen.getByDisplayValue("MODEL_KEY")).toBeDefined();
    fireEvent.change(value, { target: { value: "sample" } });
    fireEvent.change(screen.getByLabelText(/Arguments/), {
      target: { value: "exec\n$HOME with spaces" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save and approve" }));
    expect(await screen.findByText("Runner approved.")).toBeDefined();
    expect(saveRunner).toHaveBeenCalledWith({
      executable: "/bin/cli",
      args: ["exec", "$HOME with spaces"],
      env: { MODEL_KEY: "sample" },
    });
    expect(value.value).toBe("");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["rebase-job"] });
    fireEvent.click(screen.getByRole("button", { name: "Remove runner" }));
    expect(await screen.findByText("Runner removed.")).toBeDefined();
    expect(removeRunner).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Variable value")).toBeNull();
  });
  test("refreshing data reports the number of cleared responses", async () => {
    const { client } = renderDialog();
    const invalidate = mock(client.invalidateQueries.bind(client));
    client.invalidateQueries = invalidate;
    fireEvent.click(screen.getByRole("button", { name: /Refresh data/ }));

    expect(
      await screen.findByText("Cleared 2 cached responses."),
    ).toBeDefined();
    expect(invalidateCache).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith();
  });

  test("clearing artifacts invalidates cached artifact queries", async () => {
    const { client } = renderDialog();
    const invalidate = mock(client.invalidateQueries.bind(client));
    client.invalidateQueries = invalidate;

    fireEvent.click(screen.getByRole("button", { name: /Clear artifacts/ }));

    expect(await screen.findByText("Cleared 3 artifacts.")).toBeDefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["pr-artifact"] });
  });

  test("a failed command surfaces the server message", async () => {
    clearWorktrees.mockImplementation(async () => {
      throw new Error("worktree directory is busy");
    });
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: /Clear worktrees/ }));

    expect(await screen.findByText("worktree directory is busy")).toBeDefined();
    expect(screen.queryByText(/Cleared/)).toBeNull();
  });

  test("Escape closes the dialog", () => {
    let closed = false;
    renderDialog(() => {
      closed = true;
    });

    fireEvent.keyDown(window, { key: "Escape" });

    expect(closed).toBe(true);
  });

  test("clicking the backdrop closes but clicking the panel does not", () => {
    let closed = 0;
    renderDialog(() => {
      closed += 1;
    });
    const dialog = screen.getByRole("dialog");

    fireEvent.mouseDown(dialog);
    expect(closed).toBe(0);

    fireEvent.mouseDown(dialog.parentElement ?? dialog);
    expect(closed).toBe(1);
  });

  test("lists configured repositories without action availability", () => {
    const config = makeConfig({
      repos: [
        { owner: "acme", name: "web" },
        { owner: "acme", name: "api" },
      ],
    });
    renderWithQuery(<SettingsDialog open config={config} onClose={() => {}} />);

    expect(screen.getByText("/Users/test/.triage/config.json")).toBeDefined();
    expect(screen.getByText("acme/web")).toBeDefined();
    expect(screen.getByText("acme/api")).toBeDefined();
    expect(screen.queryByText(/Action CLI/)).toBeNull();
  });

  test("renders nothing while closed", () => {
    renderWithQuery(
      <SettingsDialog open={false} config={makeConfig()} onClose={() => {}} />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
