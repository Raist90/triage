import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import * as actualApi from "../lib/api";
import { readSemanticDiff } from "../features/prs/diff/semanticDiffFlag";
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
        name: "Linked PRs in My PRs",
        checked: true,
      });
      expect(checkbox.getAttribute("aria-describedby")).toBe(
        "linked-prs-scope",
      );
      expect(
        screen
          .getByText(
            "Shows the → #N target label in My PRs. Takes effect on the next tab or repo switch.",
          )
          .getAttribute("id"),
      ).toBe("linked-prs-scope");
      fireEvent.click(checkbox);
      expect(localStorage.getItem(key)).toBe("false");
      dialog.unmount();

      renderDialog();
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: "Linked PRs in My PRs",
          checked: false,
        }),
      );
      expect(localStorage.getItem(key)).toBe("true");
    } finally {
      localStorage.removeItem(key);
    }
  });

  test("semantic diff is off by default, persists both states and rehydrates on launch", () => {
    const key = "triage.semanticDiff";
    try {
      localStorage.removeItem(key);
      const first = renderDialog();
      const checkbox = screen.getByRole("checkbox", {
        name: "Semantic diff",
        checked: false,
      });
      fireEvent.click(checkbox);
      expect(localStorage.getItem(key)).toBe("true");
      expect(
        screen.getByRole("checkbox", { name: "Semantic diff", checked: true }),
      ).toBe(checkbox);
      first.unmount();

      renderDialog();
      const remounted = screen.getByRole("checkbox", {
        name: "Semantic diff",
        checked: true,
      });
      fireEvent.click(remounted);
      expect(localStorage.getItem(key)).toBe("false");
      expect(
        screen.getByRole("checkbox", {
          name: "Semantic diff",
          checked: false,
        }),
      ).toBe(remounted);
    } finally {
      localStorage.removeItem(key);
    }
  });

  test("a failed semantic diff write keeps the checkbox off and reports the error", () => {
    const key = "triage.semanticDiff";
    localStorage.removeItem(key);
    const originalSetItem = localStorage.setItem;
    Object.defineProperty(localStorage, "setItem", {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error("quota exceeded");
      },
    });
    try {
      renderDialog();
      const checkbox = screen.getByRole("checkbox", {
        name: "Semantic diff",
        checked: false,
      });
      fireEvent.click(checkbox);

      expect(
        screen.getByText("Couldn’t save the Semantic diff setting."),
      ).toBeDefined();
      expect(
        screen.getByRole("checkbox", {
          name: "Semantic diff",
          checked: false,
        }),
      ).toBe(checkbox);
      expect(localStorage.getItem(key)).toBeNull();
    } finally {
      Object.defineProperty(localStorage, "setItem", {
        configurable: true,
        writable: true,
        value: originalSetItem,
      });
      localStorage.removeItem(key);
    }
  });

  test("unreadable semantic diff storage defaults to off without throwing", () => {
    const originalGetItem = localStorage.getItem;
    Object.defineProperty(localStorage, "getItem", {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error("storage blocked");
      },
    });
    try {
      renderDialog();
      expect(
        screen.getByRole("checkbox", {
          name: "Semantic diff",
          checked: false,
        }),
      ).toBeDefined();
      expect(readSemanticDiff()).toBe(false);
    } finally {
      Object.defineProperty(localStorage, "getItem", {
        configurable: true,
        writable: true,
        value: originalGetItem,
      });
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

  test("changing Semantic diff preserves a failed data action’s error", async () => {
    const key = "triage.semanticDiff";
    localStorage.removeItem(key);
    invalidateCache.mockImplementation(async () => {
      throw new Error("could not refresh data");
    });
    try {
      renderDialog();
      fireEvent.click(screen.getByRole("button", { name: /Refresh data/ }));
      const error = await screen.findByText("could not refresh data");

      fireEvent.click(screen.getByRole("checkbox", { name: "Semantic diff" }));

      expect(localStorage.getItem(key)).toBe("true");
      expect(screen.getByText("could not refresh data")).toBe(error);
    } finally {
      localStorage.removeItem(key);
    }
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
});
