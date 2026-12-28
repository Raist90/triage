import {
  afterAll,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  test,
} from "bun:test";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import * as actualApi from "../../lib/api";
import { LIVE_BASE_MS } from "../../lib/liveRefresh";
import type { PRListResponse } from "../../lib/types";
import { useUIStore } from "../../stores/ui";
import { makeDiffResponse, makePR } from "../../test/fixtures";
import { createTestQueryClient, renderWithQuery } from "../../test/render";

const getPRs = mock(async (): Promise<PRListResponse> => ({
  prs: [],
  viewer: { login: "viewer", name: "Viewer" },
}));

const getPR = mock(async () => ({ pr: makePR() }));
const getPRDiff = mock(async () => makeDiffResponse([]));

mock.module("../../lib/api", () => ({
  ...actualApi,
  getPRs,
  getPR,
  getPRDiff,
}));

const { PRList } = await import("./PRList");
const { linkedOrder } = await import("./linked/prLinks");

const initialUIState = useUIStore.getState();

beforeEach(() => {
  useUIStore.setState(initialUIState, true);
  // The snapshot is taken at module load; an earlier test file in the same
  // process may have left a selection behind.
  useUIStore.setState({
    prScope: { kind: "repos" },
    lastDeckScope: null,
    selectedPR: null,
    detailOpen: false,
  });
  getPRs.mockClear();
  getPR.mockClear();
  getPRDiff.mockClear();
  getPR.mockImplementation(async () => ({ pr: makePR() }));
  getPRDiff.mockImplementation(async () => makeDiffResponse([]));
});

afterAll(() => {
  mock.module("../../lib/api", () => actualApi);
});

const newest = makePR({
  number: 2,
  title: "Newest change",
  updatedAt: "2026-06-15T11:00:00Z",
});
const middle = makePR({
  number: 1,
  title: "Middle change",
  updatedAt: "2026-06-15T10:00:00Z",
});
const oldest = makePR({
  number: 3,
  title: "Oldest draft",
  isDraft: true,
  updatedAt: "2026-06-15T09:00:00Z",
});

function listResponse(prs = [middle, newest, oldest]): PRListResponse {
  return { prs, viewer: { login: "viewer", name: "Viewer" } };
}

async function renderList() {
  const result = renderWithQuery(<PRList tabID="all" tabLabel="All open" />);
  await screen.findByRole("grid");
  return result;
}

describe("PRList", () => {
  test("repository navigation has one Tab stop and restores it on Escape", async () => {
    getPRs.mockImplementation(async () => listResponse());
    renderWithQuery(
      <PRList
        tabID="all"
        tabLabel="All open"
        repos={[
          { owner: "acme", name: "api" },
          { owner: "acme", name: "web" },
        ]}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Repository scope" });
    await within(toolbar).findByRole("button", { name: "acme/web 3" });
    const buttons = within(toolbar).getAllByRole("button");
    const checkFocus = (index: number) => {
      expect(document.activeElement).toBe(buttons[index]);
      expect(buttons.map((button) => button.tabIndex)).toEqual(
        buttons.map((_, i) => (i === index ? 0 : -1)),
      );
      expect(useUIStore.getState().prScope.kind).toBe("repos");
    };
    checkFocus(0);
    for (const [key, index] of [
      ["ArrowUp", 0],
      ["ArrowDown", 1],
      ["End", 2],
      ["ArrowDown", 2],
      ["ArrowUp", 1],
      ["Home", 0],
      ["End", 2],
    ] as const) {
      fireEvent.keyDown(document.activeElement!, { key });
      checkFocus(index);
    }
    expect(fireEvent.keyDown(buttons[2], { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(buttons[2], { key: "Tab", shiftKey: true })).toBe(
      true,
    );
    // Native buttons activate through a click on Enter or Space.
    fireEvent.click(buttons[2]);
    const grid = await screen.findByRole("grid");
    expect(document.activeElement).toBe(grid);
    fireEvent.keyDown(grid, { key: "Escape" });
    const restored = screen.getByRole("button", { name: "acme/web 3" });
    expect(document.activeElement).toBe(restored);
    expect(restored.tabIndex).toBe(0);
  });

  test("marks a draft with blockers as a draft", async () => {
    const draft = { ...oldest, mergeable: "conflicting" as const };
    getPRs.mockImplementation(async () => listResponse([draft]));

    useUIStore.getState().openPRScope({ kind: "repo", repo: draft.repo });
    renderWithQuery(<PRList tabID="mine" tabLabel="My PRs" />);
    const row = await screen.findByRole("gridcell");
    expect(within(row).getByRole("img", { name: "Draft" })).toBeDefined();
    expect(within(row).queryByText("Merge conflicts")).toBeNull();
  });

  test("shows incomplete My PRs coverage with no loaded rows", async () => {
    getPRs.mockImplementation(async () => ({
      ...listResponse([]),
      incompleteRepos: [{ repo: "acme/api", status: "failed" }],
    }));
    renderWithQuery(<PRList tabID="mine" tabLabel="My PRs" />);
    const coverage = await screen.findByText("Partial results · 1 incomplete");
    fireEvent.click(coverage);
    expect(screen.getByText("acme/api")).toBeDefined();
    expect(screen.getAllByText("0 loaded")).toHaveLength(1);
  });

  test.each([
    ["mine", "My PRs", "All my PRs"],
    ["review", "Review requested", "All review requests"],
    ["all", "All open", "All open PRs"],
  ] as const)(
    "%s navigates repository scopes using one response and restores Back focus",
    async (tabID, tabLabel, allLabel) => {
      const other = makePR({
        ...middle,
        repo: "acme/web",
        title: "Same number, another repo",
      });
      getPRs.mockImplementation(async () =>
        listResponse([
          { ...middle, repo: "acme/api" },
          { ...oldest, repo: "acme/api" },
          other,
        ]),
      );
      renderWithQuery(
        <PRList
          tabID={tabID}
          tabLabel={tabLabel}
          repos={[
            { owner: "ACME", name: "api" },
            { owner: "acme", name: "web" },
            { owner: "acme", name: "empty" },
          ]}
        />,
      );
      const root = screen.getByRole("navigation", { name: "Repositories" });
      await within(root).findByRole("button", { name: "ACME/api 2" });
      expect(screen.getAllByText("3")).toHaveLength(1);
      expect(
        within(root)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual([`${allLabel}3`, "ACME/api2", "acme/web1", "acme/empty0"]);
      expect(
        screen.queryByRole("button", { name: "Refresh from GitHub" }),
      ).toBeNull();
      fireEvent.click(
        within(root).getByRole("button", { name: `${allLabel} 3` }),
      );
      const grid = screen.getByRole("grid");
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(3);
      const group = within(grid).getByRole("button", { name: "acme/api 2" });
      expect(
        within(group.closest("section")!).getByRole("img", { name: "Draft" }),
      ).toBeDefined();
      fireEvent.click(group);
      expect(group.getAttribute("aria-expanded")).toBe("false");
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(1);
      fireEvent.click(
        screen.getByRole("button", { name: "Search pull requests" }),
      );
      fireEvent.change(screen.getByLabelText("Search pull requests"), {
        target: { value: oldest.title },
      });
      expect(
        within(grid)
          .getByRole("button", { name: "acme/api 1" })
          .getAttribute("aria-expanded"),
      ).toBe("true");
      fireEvent.keyDown(screen.getByLabelText("Search pull requests"), {
        key: "Escape",
      });
      fireEvent.keyDown(screen.getByLabelText("Search pull requests"), {
        key: "Escape",
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Back to repositories" }),
      );
      const allButton = screen.getByRole("button", { name: `${allLabel} 3` });
      expect(document.activeElement).toBe(allButton);
      expect(allButton.className).not.toContain("bg-accent/10");
      fireEvent.click(screen.getByRole("button", { name: "ACME/api 2" }));
      expect(screen.getAllByRole("gridcell")).toHaveLength(2);
      expect(screen.queryByRole("columnheader")).toBeNull();
      expect(screen.getByRole("img", { name: "Draft" })).toBeDefined();
      expect(getPRs.mock.calls).toHaveLength(1);
      expect(getPRs).toHaveBeenCalledWith({
        tab: tabID,
        repo: null,
        refresh: false,
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Back to repositories" }),
      );
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "ACME/api 2" }),
      );
    },
  );

  test("PR scope changes reset filters and retain only in-scope detail", () => {
    const state = useUIStore.getState();
    state.selectPR("acme/api#12");
    state.setFilterQuery("fix");
    state.toggleHideDrafts();
    state.setDetailIntent({ prKey: "acme/api#12", token: 1 });
    state.openPRScope({ kind: "all" });
    expect(useUIStore.getState()).toMatchObject({
      selectedPR: "acme/api#12",
      detailOpen: true,
      detailIntent: null,
      prFilters: { query: "", hideDrafts: false },
    });
    state.openPRScope({ kind: "repos" });
    state.openPRScope({ kind: "repo", repo: "ACME/api" });
    expect(useUIStore.getState().detailOpen).toBe(true);
    state.openPRScope({ kind: "repos" });
    expect(useUIStore.getState().detailOpen).toBe(true);
    state.openPRScope({ kind: "repo", repo: "acme/web" });
    expect(useUIStore.getState()).toMatchObject({
      selectedPR: null,
      detailOpen: false,
    });
    state.setActiveTab("mine");
    state.openPRScope({ kind: "all" });
    state.setActiveTab("mine");
    expect(useUIStore.getState()).toMatchObject({
      prScope: { kind: "repos" },
      lastDeckScope: { kind: "all" },
    });
  });

  test.each(["review", "all"] as const)(
    "%s opens at repositories when switching tabs",
    (tab) => {
      const state = useUIStore.getState();
      state.setActiveTab("mine");
      state.openPRScope({ kind: "repo", repo: middle.repo });
      state.setFilterQuery("fix");
      state.selectPR("acme/web#1");
      state.setActiveTab(tab);
      expect(useUIStore.getState()).toMatchObject({
        prScope: { kind: "repos" },
        lastDeckScope: null,
        prFilters: { query: "" },
        selectedPR: null,
        detailOpen: false,
      });
    },
  );
});

describe("All open deck", () => {
  beforeEach(() => {
    useUIStore.getState().openPRScope({ kind: "all" });
  });

  test("shows pull requests newest first", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    const rows = screen.getAllByRole("gridcell");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Newest change"),
      expect.stringContaining("Middle change"),
      expect.stringContaining("Oldest draft"),
    ]);
    expect(getPRs).toHaveBeenCalledWith({
      tab: "all",
      repo: null,
      refresh: false,
    });
  });

  test("all open keeps needs-you priority", async () => {
    useUIStore.getState().openPRScope({ kind: "repo", repo: middle.repo });
    const needsYou = makePR({
      number: 7,
      title: "Needs a look",
      author: "octocat",
      reviewRequested: true,
    });
    getPRs.mockImplementation(async () => listResponse([needsYou, middle]));

    renderWithQuery(<PRList tabID="all" tabLabel="All open" />);
    await screen.findByRole("grid");

    const rows = screen.getAllByRole("gridcell");
    expect(rows[0].textContent).toContain("Needs a look");
    expect(
      within(rows[0]).getByRole("img", { name: "Ready for review" }),
    ).toBeDefined();
    expect(rows[0].textContent).not.toContain("Needs you");
  });

  test("Home and End move the PR cursor independently of selection", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    const grid = screen.getByRole("grid");
    const rows = within(grid).getAllByRole("gridcell");
    fireEvent.keyDown(grid, { key: "End" });
    expect(grid.getAttribute("aria-activedescendant")).toBe(rows[2].id);
    expect(useUIStore.getState().selectedPR).toBeNull();
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.keyDown(grid, { key: "Home" });
    expect(grid.getAttribute("aria-activedescendant")).toBe(rows[0].id);
    expect(rows[2].getAttribute("aria-selected")).toBe("true");
    expect(fireEvent.keyDown(grid, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(grid, { key: "Tab", shiftKey: true })).toBe(true);
    fireEvent.keyDown(grid, { key: "Escape" });
    expect(useUIStore.getState().selectedPR).toBeNull();
    expect(document.activeElement).toBe(grid);
  });

  test("ArrowDown moves the cursor without opening; Enter opens", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    const listbox = screen.getByRole("grid");
    fireEvent.keyDown(listbox, { key: "ArrowDown" });

    const rows = screen.getAllByRole("gridcell");
    expect(listbox.getAttribute("aria-activedescendant")).toBe(rows[1].id);
    expect(
      rows.every((row) => row.getAttribute("aria-selected") === "false"),
    ).toBe(true);
    expect(useUIStore.getState().selectedPR).toBeNull();

    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(useUIStore.getState().selectedPR).toBe("acme/web#1");
  });

  test("clicking a row opens it without waiting for the cursor", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    fireEvent.click(screen.getAllByRole("gridcell")[1]);

    expect(useUIStore.getState().selectedPR).toBe("acme/web#1");
  });

  test("ArrowUp stops at the first row instead of wrapping", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    const listbox = screen.getByRole("grid");
    fireEvent.keyDown(listbox, { key: "ArrowUp" });

    const rows = screen.getAllByRole("gridcell");
    expect(listbox.getAttribute("aria-activedescendant")).toBe(rows[0].id);
    expect(useUIStore.getState().selectedPR).toBeNull();

    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(useUIStore.getState().selectedPR).toBe("acme/web#2");
    expect(getPR).not.toHaveBeenCalled();
  });

  test("search narrows the list without a new request", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    const callCount = getPRs.mock.calls.length;

    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    const search = screen.getByLabelText("Search pull requests");
    fireEvent.change(search, { target: { value: "middle" } });

    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(1),
    );
    expect(screen.getByText("Middle change")).toBeDefined();
    expect(getPRs.mock.calls.length).toBe(callCount);
  });

  test("search replaces the toolbar until Escape clears and closes it", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    const search = screen.getByRole("textbox", {
      name: "Search pull requests",
    });
    expect(document.activeElement).toBe(search);
    expect(screen.queryByRole("button", { name: "All repos" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Refresh from GitHub" }),
    ).toBeNull();

    fireEvent.change(search, { target: { value: "middle" } });
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.getByRole("textbox", { name: "Search pull requests" })).toBe(
      search,
    );
    expect((search as HTMLInputElement).value).toBe("");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(
      screen.queryByRole("textbox", { name: "Search pull requests" }),
    ).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("grid"));
  });

  test("empty search stays open when focus moves to Close", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    const close = screen.getByRole("button", { name: "Close search" });
    close.focus();
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(document.activeElement).toBe(screen.getByRole("grid"));
  });

  test("closing search clears a query with no results and restores filters", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "no-such-pr" },
    });

    await screen.findByRole("group", {
      name: "All open PRs pull requests",
    });
    expect(
      screen.queryByRole("button", { name: "Filter pull requests" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(
      screen.queryByRole("textbox", { name: "Search pull requests" }),
    ).toBeNull();
    expect(await screen.findByRole("grid")).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { name: "Filter pull requests" }),
    );

    expect(
      await screen.findByRole("checkbox", { name: "Hide drafts" }),
    ).toBeDefined();
  });

  test("draft-only lists omit headings and missing opening times", async () => {
    useUIStore.getState().openPRScope({ kind: "repo", repo: oldest.repo });
    getPRs.mockImplementation(async () => listResponse([oldest]));
    await renderList();

    expect(screen.queryByRole("columnheader")).toBeNull();
    expect(screen.getByText(/^updated/).hasAttribute("title")).toBe(false);
    expect(screen.getByText(oldest.title)).toBeDefined();
  });

  test("the toolbar shows the total once and there is no list footer", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    const toolbar = screen.getByText("All open PRs").parentElement!;
    expect(within(toolbar).getAllByText("3")).toHaveLength(1);
    expect(screen.queryByText("j k move · enter open · f filter")).toBeNull();
  });

  test("keys stay inert while a placeholder load is on screen", async () => {
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "all"], listResponse());
    getPRs.mockImplementation(() => new Promise<PRListResponse>(() => {}));

    const { rerender } = renderWithQuery(
      <PRList tabID="all" tabLabel="All open" />,
      { client },
    );
    expect(await screen.findAllByRole("gridcell")).toHaveLength(3);

    // A new tab keeps the old rows in `data` while the skeleton renders.
    act(() => useUIStore.getState().openPRScope({ kind: "all" }));
    rerender(<PRList tabID="mine" tabLabel="My PRs" />);
    await screen.findAllByText("Loading…");

    const surface = screen.getByRole("group", {
      name: "All my PRs pull requests",
    });
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);
    expect(surface.getAttribute("aria-activedescendant")).toBeNull();

    act(() => useUIStore.setState({ selectedPR: null }));
    fireEvent.keyDown(surface, { key: "ArrowDown" });
    expect(useUIStore.getState().selectedPR).toBeNull();
  });

  test("keys stay inert while the list is in an error state", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: 0, gcTime: Infinity },
      },
    });
    client.setQueryData(["prs", null, "all"], listResponse());
    getPRs.mockImplementation(() => Promise.reject(new Error("boom")));

    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, {
      client,
    });
    await screen.findByText(/Can’t load pull requests/);

    const surface = screen.getByRole("group", {
      name: "All open PRs pull requests",
    });
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);
    expect(surface.getAttribute("aria-activedescendant")).toBeNull();

    act(() => useUIStore.setState({ selectedPR: null }));
    fireEvent.keyDown(surface, { key: "ArrowDown" });
    expect(useUIStore.getState().selectedPR).toBeNull();
  });

  test("refresh bypasses the cache and replaces the rows", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    getPRs.mockImplementation(async () =>
      listResponse([makePR({ number: 9, title: "Fresh from GitHub" })]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(screen.getByText("Fresh from GitHub")).toBeDefined(),
    );
    expect(getPRs).toHaveBeenLastCalledWith({
      tab: "all",
      repo: null,
      refresh: true,
    });
  });

  test("refresh re-reads the open pull request and its diff", async () => {
    getPRs.mockImplementation(async () => listResponse());
    useUIStore.setState({ selectedPR: "acme/web#2", detailOpen: true });
    const { client } = await renderList();

    const moved = { ...newest, headSHA: "def9999" };
    getPR.mockImplementation(async () => ({ pr: moved }));
    getPRDiff.mockImplementation(async () =>
      makeDiffResponse([], { headSHA: moved.headSHA }),
    );
    getPRs.mockImplementation(async () =>
      listResponse([moved, middle, oldest]),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(getPR).toHaveBeenLastCalledWith({
        repo: "acme/web",
        number: 2,
        refresh: true,
      }),
    );
    await waitFor(() =>
      expect(getPRDiff).toHaveBeenLastCalledWith({
        repo: "acme/web",
        number: 2,
        refresh: true,
      }),
    );
    expect(
      client.getQueryData(["pr-diff", "acme/web", 2, "def9999"]),
    ).toBeDefined();
  });

  test("opening a pull request re-reads a detail from an older head", async () => {
    getPRs.mockImplementation(async () => listResponse());
    getPR.mockImplementation(async () => ({ pr: newest }));
    const { client } = await renderList();
    client.setQueryData(["pr", "acme/web", 2], {
      pr: { ...newest, headSHA: "oldsha" },
    });

    fireEvent.keyDown(screen.getByRole("grid"), { key: "Enter" });

    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/web#2"),
    );
    await waitFor(() =>
      expect(getPR).toHaveBeenCalledWith({
        repo: "acme/web",
        number: 2,
        refresh: true,
      }),
    );
  });

  test("ArrowDown stops at the last row and Enter opens it once", async () => {
    getPRs.mockImplementation(async () => listResponse());
    const { client } = await renderList();
    // A stale detail under the last row is re-read once, when Enter opens it.
    client.setQueryData(["pr", "acme/web", 3], {
      pr: { ...oldest, headSHA: "oldsha" },
    });

    const listbox = screen.getByRole("grid");
    const options = screen.getAllByRole("gridcell");
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe(options[1].id);
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe(options[2].id);
    expect(useUIStore.getState().selectedPR).toBeNull();

    fireEvent.keyDown(listbox, { key: "Enter" });
    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/web#3"),
    );
    await waitFor(() => expect(getPR).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe(options[2].id);
  });

  test("Escape clears selection but keeps the cursor", () => {
    getPRs.mockImplementation(async () => listResponse());
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "all"], listResponse());
    useUIStore.setState({ selectedPR: "acme/web#2", detailOpen: true });
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, {
      client,
    });
    const listbox = screen.getByRole("grid");
    const options = screen.getAllByRole("gridcell");
    expect(options[0].getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(listbox, { key: "Escape" });

    expect(useUIStore.getState().selectedPR).toBeNull();
    expect(listbox.getAttribute("aria-activedescendant")).toBe(options[0].id);
  });

  test("filters the draft row out from the filter popover", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    fireEvent.click(
      screen.getByRole("button", { name: "Filter pull requests" }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Hide drafts" }));

    await waitFor(() => expect(screen.queryByText("Oldest draft")).toBeNull());
    expect(useUIStore.getState().prFilters.hideDrafts).toBe(true);
  });

  test("fullscreen stops the list's live refresh", async () => {
    getPRs.mockImplementation(async () => listResponse());
    const originalHasFocus = document.hasFocus.bind(document);
    document.hasFocus = () => true;
    jest.useFakeTimers();
    try {
      // Primed cache so the list mounts now and the live timer arms under the
      // fake clock.
      const client = createTestQueryClient();
      client.setQueryData(["prs", null, "all"], listResponse());
      renderWithQuery(<PRList tabID="all" tabLabel="All open" />, {
        client,
      });
      expect(screen.getByRole("grid")).toBeDefined();

      act(() => {
        jest.advanceTimersByTime(LIVE_BASE_MS);
      });
      expect(getPRs).toHaveBeenCalledTimes(1);

      act(() => {
        useUIStore.setState({ detailFullscreen: true });
      });
      act(() => {
        jest.advanceTimersByTime(LIVE_BASE_MS * 2);
      });
      expect(getPRs).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
      document.hasFocus = originalHasFocus;
    }
  });

  test("shows repo scope in the toolbar and omits repo labels from rows", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    expect(screen.queryByTitle("Filter by repository")).toBeNull();
    expect(screen.getByRole("button", { name: "acme/web 3" })).toBeDefined();
    for (const row of screen.getAllByRole("gridcell")) {
      expect(row.textContent).not.toContain("acme/");
    }
  });

  test("filter chips use the shared chip and Clear clears filters", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    fireEvent.click(
      screen.getByRole("button", { name: "Filter pull requests" }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Hide drafts" }));

    const chip = await screen.findByRole("button", {
      name: "Remove filter: Hide drafts",
    });
    expect(chip.className).toContain("h-6");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(useUIStore.getState().prFilters.hideDrafts).toBe(false);
  });

  test("an empty response renders the empty state", async () => {
    getPRs.mockImplementation(async () => listResponse([]));
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />);

    expect(
      await screen.findByText(/No pull requests in All open/),
    ).toBeDefined();
  });
});

describe("PRList linked targets", () => {
  const mergeable = {
    defaultBranch: "main",
    author: "viewer",
    reviewState: "none" as const,
    checkStatus: "success" as const,
    mergeable: "mergeable" as const,
    mergeStateStatus: "clean" as const,
  };
  const tip = makePR({
    repo: "acme/api",
    number: 130,
    title: "Tip change",
    branch: "feature-tip",
    baseBranch: "feature-middle",
    updatedAt: "2026-06-15T12:00:00Z",
    ...mergeable,
  });
  const middle = makePR({
    repo: "acme/api",
    number: 129,
    title: "Child change",
    branch: "feature-middle",
    baseBranch: "feature-base",
    updatedAt: "2026-06-15T11:00:00Z",
    ...mergeable,
  });
  const base = makePR({
    repo: "acme/api",
    number: 127,
    title: "Stack base change",
    branch: "feature-base",
    baseBranch: "main",
    updatedAt: "2026-06-15T13:00:00Z",
    ...mergeable,
  });
  const linkedResponse = (prs = [tip, middle, base]): PRListResponse => ({
    prs,
    viewer: { login: "viewer", name: "Viewer" },
    ownerSummaries: Object.fromEntries(
      prs.map((pr) => [
        `${pr.repo.toLowerCase()}#${pr.number}`,
        { progress: { status: "current" as const } },
      ]),
    ),
  });

  function mockList(response: PRListResponse) {
    getPRs.mockImplementation(async () => response);
  }

  function renderMine(aggregate = false) {
    useUIStore
      .getState()
      .openPRScope(
        aggregate ? { kind: "all" } : { kind: "repo", repo: base.repo },
      );
    return renderWithQuery(<PRList tabID="mine" tabLabel="My PRs" />);
  }

  function mockPreviewLayout(
    width: number,
    height: number,
    previewScrollHeight: number,
  ) {
    const originalHeight = Object.getOwnPropertyDescriptor(
      window,
      "innerHeight",
    );
    const originalWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const originalScrollHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollHeight",
    );
    const setViewport = (nextWidth: number, nextHeight: number) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: nextWidth,
      });
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: nextHeight,
      });
    };
    setViewport(width, height);
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return this.hasAttribute("data-stack-preview")
          ? previewScrollHeight
          : 0;
      },
    });
    return {
      setViewport,
      restore() {
        if (originalHeight)
          Object.defineProperty(window, "innerHeight", originalHeight);
        if (originalWidth)
          Object.defineProperty(window, "innerWidth", originalWidth);
        if (originalScrollHeight)
          Object.defineProperty(
            HTMLElement.prototype,
            "scrollHeight",
            originalScrollHeight,
          );
        else
          delete (HTMLElement.prototype as { scrollHeight?: number })
            .scrollHeight;
      },
    };
  }

  test("placeholder data suppresses linked ordering", () => {
    const response = linkedResponse();
    const prs = response.prs;
    const summaries = response.ownerSummaries;
    expect(linkedOrder(prs, summaries, "mine", "viewer", true)).toEqual([]);
    expect(
      linkedOrder(prs, summaries, "mine", "viewer", false).map(
        (pr) => pr.title,
      ),
    ).toEqual([base.title, tip.title, middle.title]);
  });

  test("placeholder load withholds linked stacks and targets", async () => {
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "all"], linkedResponse());
    getPRs.mockImplementation(() => new Promise<PRListResponse>(() => {}));
    useUIStore.getState().openPRScope({ kind: "all" });
    const { rerender } = renderWithQuery(
      <PRList tabID="all" tabLabel="All open" />,
      { client },
    );
    const grid = await screen.findByRole("grid");
    expect(within(grid).getAllByLabelText(/Stack in this tab/)).toHaveLength(3);

    rerender(<PRList tabID="mine" tabLabel="My PRs" />);
    await screen.findAllByText("Loading…");
    expect(
      screen.queryAllByLabelText(/Stack in this tab|Based on/),
    ).toHaveLength(0);
    expect(
      screen.queryByRole("group", { name: "Stack in this tab" }),
    ).toBeNull();
  });

  test("fork children show their visible targets for ready and draft PRs", async () => {
    const draft = makePR({
      ...tip,
      number: 131,
      title: "Draft sibling",
      isDraft: true,
      baseBranch: base.branch,
      branch: "draft-sibling",
    });
    const blocked = { ...middle, checkStatus: "failure" as const };
    mockList(linkedResponse([tip, blocked, base, draft]));
    renderMine();

    const grid = await screen.findByRole("grid");
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(4);
    expect(grid.querySelector(".linked-group")).toBeNull();
    expect(
      within(grid).queryByRole("button", { name: /linked pull requests/ }),
    ).toBeNull();

    const cases = [
      { status: "Ready for review", title: middle.title, target: 127 },
      { status: "Draft", title: draft.title, target: 127 },
      { status: "Ready for review", title: tip.title, target: 129 },
    ];
    for (const { status, title, target } of cases) {
      const row = within(grid)
        .getByTitle(title)
        .closest<HTMLElement>('[role="gridcell"]')!;
      expect(within(row).getByRole("img", { name: status })).toBeDefined();
      const targetLabel = within(row).getByLabelText(
        "Based on acme/api#" + target,
      );
      expect(targetLabel.textContent).toBe("→ #" + target);
      expect(targetLabel.className).toContain("text-fg-muted");
      expect(within(targetLabel).getByText("→").className).toContain(
        "text-fg-faint",
      );
    }
    const rootRow = within(grid)
      .getByTitle(base.title)
      .closest<HTMLElement>('[role="gridcell"]')!;
    expect(within(rootRow).queryByLabelText(/Based on/)).toBeNull();
  });

  test("qualifies linked targets with the same number in different repositories", async () => {
    const upstream = {
      ...base,
      repo: "acme/web",
      headRepo: base.repo,
      title: "Upstream target",
      updatedAt: "2026-06-15T10:00:00Z",
    };
    mockList(linkedResponse([middle, base, upstream]));
    renderMine(true);

    const grid = await screen.findByRole("grid");
    const label = within(grid).getByLabelText(
      "Based on acme/api#127, acme/web#127",
    );
    expect(label.textContent).toBe("→ #127, acme/web#127");
  });

  test("linked targets render on flat rows without any bucket collapse control", async () => {
    const blocked = { ...middle, checkStatus: "failure" as const };
    mockList(linkedResponse([tip, blocked, base]));
    renderMine();

    const grid = await screen.findByRole("grid");
    const b = within(grid)
      .getByTitle(middle.title)
      .closest<HTMLElement>('[role="gridcell"]')!;
    expect(b.getAttribute("aria-selected")).toBe("false");
    expect(within(b).getByLabelText("Stack in this tab, 2 of 3")).toBeDefined();
    expect(within(grid).queryByText("Ready")).toBeNull();
    expect(screen.queryByRole("button", { name: /Ready/ })).toBeNull();
  });

  test("filtered stack members remain available in the preview", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(
      within(grid).getByLabelText("Stack in this tab, 3 of 3"),
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "Tip change" },
    });

    await waitFor(() =>
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(1),
    );
    fireEvent.mouseEnter(
      within(grid).getByLabelText("Stack in this tab, 3 of 3"),
    );
    const preview = screen.getByRole("group", { name: "Stack in this tab" });
    const buttons = within(preview).getAllByRole("button");
    expect(buttons.map((b) => b.title)).toEqual([
      base.title,
      middle.title,
      tip.title,
    ]);
    fireEvent.click(buttons[0]);
    expect(useUIStore.getState().selectedPR).toBe("acme/api#127");
    expect(preview.isConnected).toBe(false);
  });

  test("long stacks show compact positions and highlight only related rows", async () => {
    const chain = Array.from({ length: 6 }, (_, i) => ({
      ...base,
      number: i + 1,
      branch: "step-" + i,
      baseBranch: i === 0 ? "main" : "step-" + (i - 1),
    }));
    mockList(linkedResponse([...chain, base]));
    renderMine();
    const grid = await screen.findByRole("grid");
    const trigger = within(grid).getByLabelText("Stack in this tab, 4 of 6");
    expect(trigger.textContent).toBe("4/6");
    fireEvent.mouseEnter(trigger);
    expect(grid.querySelectorAll('[role="gridcell"].bg-raised')).toHaveLength(
      6,
    );
    fireEvent.mouseLeave(trigger);
    expect(grid.querySelectorAll('[role="gridcell"].bg-raised')).toHaveLength(
      0,
    );
  });

  test("capped results retain direct targets without positions", async () => {
    mockList({
      ...linkedResponse(),
      incompleteRepos: [{ repo: base.repo, status: "capped" }],
    });
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).queryByLabelText(/Stack in this tab/)).toBeNull();
    expect(within(grid).getByLabelText("Based on acme/api#129")).toBeDefined();
  });

  test("uses the repository default even when it is not main", async () => {
    mockList(
      linkedResponse([
        { ...tip, defaultBranch: tip.baseBranch },
        middle,
        { ...base, defaultBranch: "trunk" },
      ]),
    );
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).queryByLabelText("Based on acme/api#129")).toBeNull();
    expect(within(grid).getByTitle("Targets main").textContent).toBe("→ main");
  });

  test("right opens the stack and Escape restores the grid cursor", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    const start = grid.getAttribute("aria-activedescendant");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    const next = grid.getAttribute("aria-activedescendant");
    expect(next).not.toBe(start);

    for (const key of ["ArrowRight", "ArrowLeft"]) {
      fireEvent.keyDown(grid, { key });
      if (key === "ArrowRight") {
        expect(
          screen.getByRole("group", { name: "Stack in this tab" }),
        ).toBeDefined();
        fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
        expect(document.activeElement?.getAttribute("aria-current")).toBe(
          "true",
        );
        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
        expect(document.activeElement).toBe(grid);
        expect(
          screen.queryByRole("group", { name: "Stack in this tab" }),
        ).toBeNull();
      }
      expect(grid.getAttribute("aria-activedescendant")).toBe(next);
      expect(useUIStore.getState().selectedPR).toBeNull();
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(3);
    }

    fireEvent.keyDown(grid, { key: "ArrowUp" });
    expect(grid.getAttribute("aria-activedescendant")).toBe(start);
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(document.getElementById(start!)?.getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  test.each(["all", "review"] as const)(
    "%s keeps the target label for incomplete coverage",
    async (tabID) => {
      mockList(linkedResponse([tip, middle]));
      useUIStore.getState().openPRScope({ kind: "all" });
      renderWithQuery(<PRList tabID={tabID} tabLabel={tabID} />);
      const grid = await screen.findByRole("grid");
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(2);
      expect(within(grid).getByLabelText("Based on acme/api#129").title).toBe(
        "Targets feature-middle\nacme/api#129 · Child change",
      );
    },
  );

  test("the startup flag suppresses labels in My PRs", async () => {
    const key = "triage.linkedPRs";
    const previous = localStorage.getItem(key);
    localStorage.setItem(key, "false");
    try {
      mockList(linkedResponse());
      renderMine();
      const grid = await screen.findByRole("grid");
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(3);
      expect(
        within(grid).queryByLabelText(/Stack in this tab|Based on/),
      ).toBeNull();
    } finally {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    }
  });

  test("rows show the last update and reveal the opening date on hover", async () => {
    const failing = makePR({
      repo: "acme/api",
      number: 140,
      title: "Failing row",
      createdAt: "2026-06-08T12:00:00",
      additions: 18,
      deletions: 2,
      changedFiles: 2,
      updatedAt: new Date(Date.now() - 18 * 3600000).toISOString(),
      ...mergeable,
      checkStatus: "failure",
    });
    mockList({
      prs: [failing],
      viewer: { login: "viewer", name: "Viewer" },
      ownerSummaries: {
        "acme/api#140": { progress: { status: "current" } },
      },
    });
    renderMine();
    const row = await screen.findByRole("gridcell");
    expect(row.classList).toContain("rounded-sm");
    expect(within(row).getByText("#140")).toBeDefined();
    const timestamp = within(row).getByTitle("Opened on Jun 8, 2026");
    expect(timestamp.textContent).toBe("updated 18h ago");
    expect(timestamp.getAttribute("datetime")).toBe(failing.updatedAt);
    expect(within(row).queryByTitle("Checks failing")).toBeNull();
    expect(within(row).queryByTitle(/files changed/)).toBeNull();
    expect(
      within(row).getByRole("img", { name: "Ready for review" }),
    ).toBeDefined();
  });

  test("single keys leave the cursor and toolbar alone", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    const current = grid.getAttribute("aria-activedescendant");
    for (const key of ["j", "k", "/", "f"]) {
      expect(fireEvent.keyDown(grid, { key })).toBe(true);
      expect(grid.getAttribute("aria-activedescendant")).toBe(current);
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByRole("checkbox")).toBeNull();
    }
  });

  test("a repo scope ignores incomplete repos outside the scope", async () => {
    mockList({
      ...linkedResponse(),
      incompleteRepos: [{ repo: "acme/web", status: "capped" }],
    });
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(
      within(grid).getByLabelText("Stack in this tab, 3 of 3"),
    ).toBeDefined();
  });

  test("a repo scope excludes cross-repo stack members outside it", async () => {
    const forkRoot = makePR({
      ...base,
      repo: "acme/api",
      headRepo: "contributor/api",
      number: 150,
      title: "Fork root",
      branch: "fork-base",
      baseBranch: "main",
      ...mergeable,
    });
    const forkChild = makePR({
      ...middle,
      repo: "contributor/api",
      headRepo: "contributor/api",
      number: 151,
      title: "Fork child",
      branch: "fork-child",
      baseBranch: "fork-base",
      ...mergeable,
    });
    mockList(linkedResponse([forkRoot, forkChild]));
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).getByText("Fork root")).toBeDefined();
    expect(screen.queryByText("Fork child")).toBeNull();
    expect(within(grid).queryByLabelText(/Stack in this tab/)).toBeNull();
  });

  test("direct targets follow the deck order instead of raw response order", async () => {
    const olderParent = {
      ...base,
      number: 110,
      title: "Older parent",
      branch: "shared-base",
      baseBranch: "main",
      updatedAt: "2026-06-15T09:00:00Z",
      ...mergeable,
    };
    const newerParent = {
      ...base,
      number: 111,
      title: "Newer parent",
      branch: "shared-base",
      baseBranch: "main",
      updatedAt: "2026-06-15T14:00:00Z",
      ...mergeable,
    };
    const branchChild = {
      ...middle,
      number: 112,
      title: "Branch child",
      branch: "shared-child",
      baseBranch: "shared-base",
      updatedAt: "2026-06-15T15:00:00Z",
      ...mergeable,
    };
    mockList(linkedResponse([olderParent, branchChild, newerParent]));
    renderMine(true);
    const grid = await screen.findByRole("grid");
    const label = await within(grid).findByLabelText(
      "Based on acme/api#111, acme/api#110",
    );
    expect(label.textContent).toBe("→ #111, #110");
  });

  test("moving the pointer into the preview keeps it open and a member click works", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    const trigger = within(grid).getAllByLabelText(/Stack in this tab/)[0];
    fireEvent.mouseEnter(trigger);
    const preview = screen.getByRole("group", { name: "Stack in this tab" });
    const buttons = within(preview).getAllByRole("button");
    fireEvent.mouseLeave(trigger, { relatedTarget: buttons[0] });
    expect(preview.isConnected).toBe(true);
    fireEvent.mouseLeave(preview, { relatedTarget: buttons[0] });
    expect(preview.isConnected).toBe(true);
    fireEvent.click(buttons[0]);
    expect(useUIStore.getState().selectedPR).toBe("acme/api#127");
    expect(preview.isConnected).toBe(false);
  });

  test("scrolling closes the preview and restores grid focus", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    const trigger = within(grid).getAllByLabelText(/Stack in this tab/)[0];
    fireEvent.focus(trigger);
    expect(
      screen.getByRole("group", { name: "Stack in this tab" }),
    ).toBeDefined();
    fireEvent.scroll(grid);
    expect(
      screen.queryByRole("group", { name: "Stack in this tab" }),
    ).toBeNull();
    expect(document.activeElement).toBe(grid);
  });

  test("blur closes the preview and Tab returns focus to the grid", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    const trigger = within(grid).getAllByLabelText(/Stack in this tab/)[0];
    fireEvent.focus(trigger);
    fireEvent.blur(trigger, { relatedTarget: document.body });
    expect(
      screen.queryByRole("group", { name: "Stack in this tab" }),
    ).toBeNull();

    fireEvent.click(trigger);
    const preview = screen.getByRole("group", { name: "Stack in this tab" });
    expect(trigger.getAttribute("aria-controls")).toBe(preview.id);
    const buttons = within(preview).getAllByRole("button");
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(buttons[2]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(
      screen.queryByRole("group", { name: "Stack in this tab" }),
    ).toBeNull();
    expect(document.activeElement).toBe(grid);
  });

  test("Enter activates the focused preview member", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    const trigger = within(grid).getAllByLabelText(/Stack in this tab/)[0];
    fireEvent.click(trigger);
    const preview = screen.getByRole("group", { name: "Stack in this tab" });
    const buttons = within(preview).getAllByRole("button");
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(useUIStore.getState().selectedPR).toBe("acme/api#127");
    expect(
      screen.queryByRole("group", { name: "Stack in this tab" }),
    ).toBeNull();
  });

  test("preview uses the shared status labels", async () => {
    const errored = { ...middle, checkStatus: "error" as const };
    const needsReview = {
      ...tip,
      reviewState: "review_required" as const,
    };
    mockList(linkedResponse([errored, needsReview, base]));
    renderMine();
    const grid = await screen.findByRole("grid");
    const trigger = within(grid).getAllByLabelText(/Stack in this tab/)[0];
    fireEvent.mouseEnter(trigger);
    const preview = screen.getByRole("group", { name: "Stack in this tab" });
    expect(within(preview).getByText("Checks error").className).toContain(
      "text-danger",
    );
    expect(within(preview).getByText("Review required")).toBeDefined();
  });

  test("stale preview clears when the scoped repo turns incomplete", async () => {
    mockList(linkedResponse());
    const { client } = renderMine();
    const grid = await screen.findByRole("grid");
    fireEvent.mouseEnter(
      within(grid).getAllByLabelText(/Stack in this tab/)[0],
    );
    expect(
      screen.getByRole("group", { name: "Stack in this tab" }),
    ).toBeDefined();
    expect(grid.querySelectorAll('[role="gridcell"].bg-raised')).toHaveLength(
      3,
    );

    act(() => {
      client.setQueryData(["prs", null, "mine"], {
        ...linkedResponse(),
        incompleteRepos: [{ repo: base.repo, status: "capped" }],
      });
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Stack in this tab" }),
      ).toBeNull(),
    );
    expect(grid.querySelectorAll('[role="gridcell"].bg-raised')).toHaveLength(
      0,
    );

    // Restoring a valid stack must not reopen the cleared preview.
    act(() => {
      client.setQueryData(["prs", null, "mine"], linkedResponse());
    });
    await within(grid).findByLabelText("Stack in this tab, 1 of 3");
    expect(
      screen.queryByRole("group", { name: "Stack in this tab" }),
    ).toBeNull();
  });

  test("stale preview clears when a response drops the stack", async () => {
    mockList(linkedResponse());
    const { client } = renderMine();
    const grid = await screen.findByRole("grid");
    fireEvent.mouseEnter(
      within(grid).getByLabelText("Stack in this tab, 1 of 3"),
    );
    expect(
      screen.getByRole("group", { name: "Stack in this tab" }),
    ).toBeDefined();

    act(() => {
      client.setQueryData(["prs", null, "mine"], linkedResponse([tip, middle]));
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Stack in this tab" }),
      ).toBeNull(),
    );
    expect(grid.querySelectorAll('[role="gridcell"].bg-raised')).toHaveLength(
      0,
    );
  });

  test("stale preview clears when a filter hides the previewed row", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    fireEvent.mouseEnter(
      within(grid).getByLabelText("Stack in this tab, 3 of 3"),
    );
    expect(
      screen.getByRole("group", { name: "Stack in this tab" }),
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "Stack base" },
    });

    await waitFor(() =>
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(1),
    );
    expect(
      screen.queryByRole("group", { name: "Stack in this tab" }),
    ).toBeNull();
    expect(grid.querySelectorAll('[role="gridcell"].bg-raised')).toHaveLength(
      0,
    );
  });

  test("resizing the window re-anchors and clamps the preview", async () => {
    const layout = mockPreviewLayout(400, 800, 200);
    try {
      mockList(linkedResponse());
      renderMine();
      const grid = await screen.findByRole("grid");
      const trigger = within(grid).getAllByLabelText(/Stack in this tab/)[0];
      let rect = {
        x: 0,
        y: 100,
        top: 100,
        left: 0,
        right: 20,
        bottom: 120,
        width: 20,
        height: 20,
      };
      trigger.getBoundingClientRect = () => ({ ...rect }) as DOMRect;
      fireEvent.mouseEnter(trigger);

      const preview = screen.getByRole("group", {
        name: "Stack in this tab",
      });
      const body = preview.firstElementChild as HTMLElement;
      expect(preview.style.top).toBe("120px");
      expect(preview.style.left).toBe("4px");
      expect(body.style.maxHeight).toBe("360px");

      rect = {
        ...rect,
        y: 450,
        top: 450,
        left: 520,
        right: 560,
        bottom: 470,
      };
      layout.setViewport(400, 500);
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });

      expect(preview.isConnected).toBe(true);
      expect(preview.style.top).toBe("");
      expect(preview.style.bottom).toBe("50px");
      expect(preview.style.left).toBe("108px");
      expect(body.style.maxHeight).toBe("225px");
    } finally {
      layout.restore();
    }
  });

  test("preview flips above a trigger near the bottom edge", async () => {
    const layout = mockPreviewLayout(800, 500, 400);
    try {
      mockList(linkedResponse());
      renderMine();
      const grid = await screen.findByRole("grid");
      const trigger = within(grid).getAllByLabelText(/Stack in this tab/)[0];
      trigger.getBoundingClientRect = () =>
        ({
          x: 160,
          y: 440,
          top: 440,
          left: 160,
          right: 200,
          bottom: 460,
          width: 40,
          height: 20,
        }) as DOMRect;
      fireEvent.mouseEnter(trigger);

      const preview = screen.getByRole("group", {
        name: "Stack in this tab",
      });
      const body = preview.firstElementChild as HTMLElement;
      expect(preview.style.top).toBe("");
      expect(preview.style.bottom).toBe("60px");
      expect(body.style.maxHeight).toBe("225px");
    } finally {
      layout.restore();
    }
  });

  test("stacks of five members show dots instead of a count", async () => {
    const chain = Array.from({ length: 5 }, (_, i) => ({
      ...base,
      number: 200 + i,
      branch: "dot-" + i,
      baseBranch: i === 0 ? "main" : "dot-" + (i - 1),
    }));
    mockList(linkedResponse(chain));
    renderMine();
    const grid = await screen.findByRole("grid");
    const triggers = within(grid).getAllByLabelText(/Stack in this tab/);
    expect(triggers).toHaveLength(5);
    for (const trigger of triggers) {
      expect(trigger.textContent).toBe("");
      expect(trigger.querySelector("svg")).toBeNull();
    }
  });

  test("PR rows keep repository hover styles until selected", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    const rows = within(grid).getAllByRole("gridcell");
    for (const row of rows) {
      expect(row.classList).toContain("hover:bg-raised");
      expect(row.classList).toContain("hover:text-fg");
    }
    const selected = within(grid)
      .getByText("Tip change")
      .closest<HTMLElement>('[role="gridcell"]')!;
    fireEvent.click(selected);
    expect(selected.getAttribute("aria-selected")).toBe("true");
    expect(grid.getAttribute("aria-activedescendant")).toBe(selected.id);
    expect(selected.classList).toContain("bg-accent/10");
    expect(selected.classList).not.toContain("hover:bg-raised");
    expect(selected.classList).toContain("hover:text-fg");
    expect(
      rows.filter((row) => row.classList.contains("bg-accent/10")),
    ).toHaveLength(1);
    expect(
      within(selected).getByLabelText("Stack in this tab, 3 of 3").className,
    ).toContain("text-fg-muted");
    for (const row of screen.getAllByRole("gridcell")) {
      expect(row.className).not.toContain("before:bg-");
      expect(row.className).not.toContain("row-selected-rail");
    }
  });
});
