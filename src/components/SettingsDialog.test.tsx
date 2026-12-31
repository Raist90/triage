import {
  afterAll,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  test,
} from "bun:test";
import { act, fireEvent, screen } from "@testing-library/react";
import * as actualApi from "../lib/api";
import { makeConfig } from "../test/fixtures";
import { renderWithQuery } from "../test/render";

const invalidateCache = mock(async () => ({ cleared: 2 }));
const clearArtifacts = mock(async () => ({ cleared: 3 }));
const clearWorktrees = mock(async () => ({ cleared: 1 }));

mock.module("../lib/api", () => ({
  ...actualApi,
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
    <SettingsDialog
      open
      config={makeConfig()}
      connection="connected"
      configStatus="ready"
      onRetryConfig={() => {}}
      onClose={onClose}
    />,
  );
}

describe("SettingsDialog", () => {
  test("the Linked PRs setting persists both states", () => {
    const key = "triage.linkedPRs";
    try {
      const dialog = renderDialog();
      const checkbox = screen.getByRole("checkbox", {
        name: "Linked PRs and target branches",
        checked: true,
      });
      expect(checkbox.getAttribute("aria-describedby")).toBe(
        "linked-prs-scope",
      );
      expect(
        screen
          .getByText(
            "Shows the target PR or branch when it differs from the default branch. Takes effect on the next tab or repo switch.",
          )
          .getAttribute("id"),
      ).toBe("linked-prs-scope");
      fireEvent.click(checkbox);
      expect(localStorage.getItem(key)).toBe("false");
      dialog.unmount();

      renderDialog();
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: "Linked PRs and target branches",
          checked: false,
        }),
      );
      expect(localStorage.getItem(key)).toBe("true");
    } finally {
      localStorage.removeItem(key);
    }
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
    renderWithQuery(
      <SettingsDialog
        open
        config={config}
        connection="connected"
        configStatus="ready"
        onRetryConfig={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText("/Users/test/.triage/config.json")).toBeDefined();
    expect(screen.getByText("acme/web")).toBeDefined();
    expect(screen.getByText("acme/api")).toBeDefined();
    expect(screen.queryByText(/Action CLI/)).toBeNull();
  });

  test("the footer shows connection status and the viewer login", () => {
    renderWithQuery(
      <SettingsDialog
        open
        config={makeConfig()}
        connection="disconnected"
        configStatus="ready"
        onRetryConfig={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Disconnected");
    expect(screen.getByText("@viewer")).toBeDefined();
  });

  test("a config error offers Retry in the dialog", () => {
    const retry = mock(() => {});
    renderWithQuery(
      <SettingsDialog
        open
        config={makeConfig()}
        connection="connected"
        configStatus="error"
        onRetryConfig={retry}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("Config unavailable.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  test("renders nothing while closed", () => {
    renderWithQuery(
      <SettingsDialog
        open={false}
        config={makeConfig()}
        connection="connected"
        configStatus="ready"
        onRetryConfig={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("config loading delays the skeleton and keeps it visible briefly", () => {
    jest.useFakeTimers();
    try {
      const { rerender } = renderWithQuery(
        <SettingsDialog
          open
          config={undefined}
          connection="connected"
          configStatus="loading"
          onRetryConfig={() => {}}
          onClose={() => {}}
        />,
      );
      expect(document.querySelector(".skeleton")).toBeNull();
      act(() => jest.advanceTimersByTime(149));
      expect(document.querySelector(".skeleton")).toBeNull();
      act(() => jest.advanceTimersByTime(1));
      expect(document.querySelector(".skeleton")).not.toBeNull();

      rerender(
        <SettingsDialog
          open
          config={makeConfig()}
          connection="connected"
          configStatus="ready"
          onRetryConfig={() => {}}
          onClose={() => {}}
        />,
      );
      act(() => jest.advanceTimersByTime(299));
      expect(document.querySelector(".skeleton")).not.toBeNull();
      act(() => jest.advanceTimersByTime(1));
      expect(document.querySelector(".skeleton")).toBeNull();
      expect(screen.getByText("acme/web")).toBeDefined();
    } finally {
      jest.useRealTimers();
    }
  });

  test("a config error displays immediately without a skeleton", () => {
    jest.useFakeTimers();
    try {
      renderWithQuery(
        <SettingsDialog
          open
          config={undefined}
          connection="connected"
          configStatus="error"
          onRetryConfig={() => {}}
          onClose={() => {}}
        />,
      );
      expect(screen.getByText("Config unavailable.")).toBeDefined();
      expect(document.querySelector(".skeleton")).toBeNull();
      act(() => jest.advanceTimersByTime(500));
      expect(document.querySelector(".skeleton")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
