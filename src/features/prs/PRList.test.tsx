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

const getPR = mock(
  async ({ repo, number }: Parameters<typeof actualApi.getPR>[0]) => ({
    pr: makePR({ repo, number }),
  }),
);
const getPRDiff = mock(async () => makeDiffResponse([]));

mock.module("../../lib/api", () => ({
  ...actualApi,
  getPRs,
  getPR,
  getPRDiff,
}));

const { PRList } = await import("./PRList");
const { pendingListQueryKey, prListQueryKey, receivePRList } =
  await import("./prListState");
const { applyPRPatch, settlePROverlay } = await import("./prOverlays");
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
  getPRs.mockReset();
  getPR.mockReset();
  getPRDiff.mockReset();
  getPRs.mockImplementation(async () => ({
    prs: [],
    viewer: { login: "viewer", name: "Viewer" },
  }));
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
  test("keeps a completed row in place until the next accepted list", async () => {
    useUIStore.getState().openPRScope({ kind: "all" });
    const client = createTestQueryClient();
    client.setQueryData(prListQueryKey("all"), listResponse());
    const key = `${middle.repo}#${middle.number}`;
    useUIStore.getState().selectPR(key);
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
    const grid = await screen.findByRole("grid");
    const rowIDs = () =>
      within(grid)
        .getAllByRole("gridcell")
        .map((row) => row.id);
    const before = rowIDs();

    act(() => {
      const token = applyPRPatch(client, key, { state: "merging" });
      settlePROverlay(client, key, token);
      receivePRList(
        client,
        "all",
        listResponse([newest, oldest]),
        "background",
      );
    });
    await screen.findByRole("img", { name: "Merged" });
    expect(rowIDs()).toEqual(before);
    expect(useUIStore.getState().selectedPR).toBe(key);

    getPRs.mockImplementation(async () => listResponse([newest, oldest]));
    fireEvent.click(await screen.findByRole("button", { name: "Update list" }));
    await waitFor(() => expect(rowIDs()).toHaveLength(2));
    expect(useUIStore.getState().selectedPR).toBe(key);
  });

  test("flags the selected row Updated without replacing its snapshot", async () => {
    useUIStore.getState().openPRScope({ kind: "all" });
    const client = createTestQueryClient();
    client.setQueryData(prListQueryKey("all"), listResponse());
    const key = `${middle.repo}#${middle.number}`;
    useUIStore.getState().selectPR(key);
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
    const grid = await screen.findByRole("grid");
    expect(within(grid).getByText("Middle change")).toBeDefined();

    const moved = { ...middle, title: "Moved remotely", headSHA: "newhead" };
    act(() => {
      receivePRList(
        client,
        "all",
        listResponse([moved, newest, oldest]),
        "background",
      );
    });
    expect(
      await within(grid).findByRole("img", { name: "Updated" }),
    ).toBeDefined();
    expect(within(grid).getByText("Middle change")).toBeDefined();
    expect(within(grid).queryByText("Moved remotely")).toBeNull();

    getPRs.mockImplementation(async () =>
      listResponse([moved, newest, oldest]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );
    expect(await within(grid).findByText("Moved remotely")).toBeDefined();
    expect(within(grid).queryByRole("img", { name: "Updated" })).toBeNull();
  });

  test("merging or closing a flagged row keeps its progress status visible", async () => {
    useUIStore.getState().openPRScope({ kind: "all" });
    const client = createTestQueryClient();
    client.setQueryData(prListQueryKey("all"), listResponse());
    const key = `${middle.repo}#${middle.number}`;
    useUIStore.getState().selectPR(key);
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
    const grid = await screen.findByRole("grid");

    act(() => {
      receivePRList(
        client,
        "all",
        listResponse([
          { ...middle, title: "Moved remotely", headSHA: "newhead" },
          newest,
          oldest,
        ]),
        "background",
      );
    });
    expect(
      await within(grid).findByRole("img", { name: "Updated" }),
    ).toBeDefined();

    act(() => {
      applyPRPatch(client, key, { state: "merging" });
    });
    expect(
      await within(grid).findByRole("img", { name: "Merging" }),
    ).toBeDefined();
    expect(within(grid).queryByRole("img", { name: "Updated" })).toBeNull();

    act(() => {
      applyPRPatch(client, key, { state: "closing" });
    });
    expect(
      await within(grid).findByRole("img", { name: "Closing" }),
    ).toBeDefined();
    expect(within(grid).queryByRole("img", { name: "Updated" })).toBeNull();
  });

  test("an optimistic draft change updates the icon without moving the row", async () => {
    useUIStore.getState().openPRScope({ kind: "all" });
    const client = createTestQueryClient();
    client.setQueryData(prListQueryKey("all"), listResponse());
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
    const grid = await screen.findByRole("grid");
    const rowIDs = () =>
      within(grid)
        .getAllByRole("gridcell")
        .map((row) => row.id);
    const before = rowIDs();
    const key = `${newest.repo}#${newest.number}`;

    let token = 0;
    act(() => {
      token = applyPRPatch(client, key, { isDraft: true });
    });
    const first = document.getElementById(before[0])!;
    await within(first).findByRole("img", { name: "Draft" });
    expect(rowIDs()).toEqual(before);

    act(() => {
      settlePROverlay(client, key, token);
      receivePRList(
        client,
        "all",
        listResponse([middle, { ...newest, isDraft: true }, oldest]),
        "background",
      );
    });
    expect(rowIDs()).toEqual(before);
    getPRs.mockImplementation(async () =>
      listResponse([middle, { ...newest, isDraft: true }, oldest]),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Update list" }));
    await waitFor(() => expect(rowIDs()[0]).toBe(before[1]));
  });

  test("keeps the accepted stack while live metadata updates after retargeting", async () => {
    const base = {
      ...newest,
      branch: "feature/base",
      baseBranch: "main",
      defaultBranch: "main",
    };
    const child = {
      ...middle,
      branch: "feature/child",
      baseBranch: base.branch,
      defaultBranch: "main",
    };
    useUIStore.getState().openPRScope({ kind: "repo", repo: base.repo });
    const client = createTestQueryClient();
    client.setQueryData(prListQueryKey("all"), listResponse([base, child]));
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
    expect(
      Boolean(screen.queryByRole("button", { name: /Collapse stack of 2/ })),
    ).toBe(true);

    act(() => {
      receivePRList(
        client,
        "all",
        listResponse([
          base,
          { ...child, title: "Retargeted child", baseBranch: "main" },
        ]),
        "background",
      );
    });
    expect(await screen.findByText("Retargeted child")).toBeDefined();
    expect(
      screen.getByRole("button", { name: /Collapse stack of 2/ }),
    ).toBeDefined();

    getPRs.mockImplementation(async () =>
      listResponse([
        base,
        { ...child, title: "Retargeted child", baseBranch: "main" },
      ]),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Update list" }));
    await waitFor(() =>
      expect(client.getQueryData(pendingListQueryKey("all"))).toBeNull(),
    );
    await waitFor(() => {
      expect(
        screen.queryAllByRole("button", { name: /Collapse stack/ }).length,
      ).toBe(0);
    });
  });

  test("keeps the solid ready icon on completed rows", async () => {
    getPRs.mockImplementation(async () =>
      listResponse([
        newest,
        { ...middle, state: "merged" },
        { ...oldest, state: "closed" },
      ]),
    );
    useUIStore.getState().openPRScope({ kind: "repo", repo: newest.repo });
    await renderList();
    for (const [name, color] of [
      ["Merged", "text-merged"],
      ["Closed", "text-danger"],
    ]) {
      const icon = screen.getByRole("img", { name });
      expect(icon.classList.contains("lucide-git-pull-request")).toBe(true);
      expect(icon.classList.contains(color)).toBe(true);
    }
  });

  test("shows the author on hover and falls back to initials if the avatar fails", async () => {
    const authorAvatarURL = "https://example.com/avatar";
    getPRs.mockImplementation(async () =>
      listResponse([makePR({ author: "octocat", authorAvatarURL })]),
    );
    useUIStore.getState().openPRScope({ kind: "all" });
    await renderList();
    const avatar = screen.getByRole("img", { name: "Author @octocat" });
    expect(avatar.title).toBe("@octocat");
    const image = avatar.querySelector("img");
    expect(image?.src).toBe(authorAvatarURL);
    fireEvent.error(image!);
    expect(avatar.textContent).toBe("OC");
  });

  test("shows the viewer’s avatar on My PRs", async () => {
    getPRs.mockImplementation(async () =>
      listResponse([makePR({ author: "viewer", title: "My change" })]),
    );
    useUIStore.getState().openPRScope({ kind: "all" });
    renderWithQuery(<PRList tabID="mine" tabLabel="My PRs" />);
    await screen.findByText("My change");
    expect(screen.getByRole("img", { name: "Author @viewer" }).title).toBe(
      "@viewer",
    );
  });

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
    expect(
      within(row).getByRole("img", { name: "Merge conflicts" }),
    ).toBeDefined();
  });

  test("combines check errors and merge conflicts in one indicator and skips pending checks", async () => {
    getPRs.mockImplementation(async () =>
      listResponse([
        { ...newest, checkStatus: "error", mergeStateStatus: "dirty" },
        { ...middle, checkStatus: "pending", mergeable: "unknown" },
      ]),
    );
    useUIStore.getState().openPRScope({ kind: "repo", repo: newest.repo });
    renderWithQuery(<PRList tabID="mine" tabLabel="My PRs" />);
    const label = "Checks failing · Merge conflicts";
    const dot = await screen.findByRole("img", { name: label });
    expect(dot.getAttribute("title")).toBe(label);
    expect(
      screen.getAllByRole("img", { name: /Checks failing|Merge conflicts/ }),
    ).toHaveLength(1);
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

  test("a repository collapsed before a search stays collapsed after clearing it", async () => {
    const apiPR = { ...middle, repo: "acme/api", title: "API change" };
    const webPR = {
      ...middle,
      repo: "acme/web",
      number: 11,
      title: "Web change",
    };
    getPRs.mockImplementation(async () => listResponse([apiPR, webPR]));
    await renderList();
    const grid = screen.getByRole("grid");
    const apiGroup = within(grid).getByRole("button", { name: "acme/api 1" });
    fireEvent.click(apiGroup);
    expect(apiGroup.getAttribute("aria-expanded")).toBe("false");
    expect(within(grid).queryByText("API change")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    const search = screen.getByLabelText("Search pull requests");
    fireEvent.change(search, { target: { value: "Web change" } });
    await waitFor(() =>
      expect(within(grid).getByText("Web change")).toBeDefined(),
    );
    expect(
      within(grid).queryByRole("button", { name: "acme/api 1" }),
    ).toBeNull();

    fireEvent.change(search, { target: { value: "" } });
    await waitFor(() =>
      expect(
        within(grid)
          .getByRole("button", { name: "acme/api 1" })
          .getAttribute("aria-expanded"),
      ).toBe("false"),
    );
    expect(within(grid).queryByText("API change")).toBeNull();
    expect(within(grid).getByText("Web change")).toBeDefined();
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
    expect(screen.getByLabelText(/^Updated /).hasAttribute("title")).toBe(
      false,
    );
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

  test("the toolbar loading label appears before the delayed skeleton", () => {
    jest.useFakeTimers();
    try {
      const client = createTestQueryClient();
      useUIStore.getState().openPRScope({ kind: "all" });
      getPRs.mockImplementation(() => new Promise<PRListResponse>(() => {}));
      renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });

      expect(screen.getByText("Loading…")).toBeDefined();
      expect(document.querySelector(".skeleton")).toBeNull();

      act(() => jest.advanceTimersByTime(150));
      expect(document.querySelector(".skeleton")).not.toBeNull();
      expect(screen.getByText("Loading…")).toBeDefined();
    } finally {
      jest.useRealTimers();
    }
  });

  test("keys stay inert while the list is in an error state", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: 0, gcTime: Infinity },
      },
    });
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

  test("manual refresh replaces the deck with a skeleton", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    let resolve!: (response: PRListResponse) => void;
    getPRs.mockImplementation(
      () =>
        new Promise<PRListResponse>((done) => {
          resolve = done;
        }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(document.querySelector(".skeleton")).toBeDefined(),
    );
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);

    act(() =>
      resolve(
        listResponse([makePR({ number: 9, title: "Fresh from GitHub" })]),
      ),
    );
    expect(await screen.findByText("Fresh from GitHub")).toBeDefined();
  });

  test("a failed manual refresh keeps the previous rows and shows the error", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    const before = screen
      .getAllByRole("gridcell")
      .map((row) => row.textContent);
    getPRs.mockImplementation(async () => {
      throw new Error("offline");
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain("offline");
    expect(
      screen.getAllByRole("gridcell").map((row) => row.textContent),
    ).toEqual(before);
  });

  test("a repository scope ignores pending changes outside it", async () => {
    const webOlder = makePR({
      repo: "acme/web",
      number: 1,
      title: "Web older",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const webNewer = makePR({
      repo: "acme/web",
      number: 2,
      title: "Web newer",
      updatedAt: "2026-06-15T11:00:00Z",
    });
    const api = makePR({
      repo: "acme/api",
      number: 3,
      title: "API change",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    const viewer = { login: "viewer", name: "Viewer" };
    useUIStore.getState().openPRScope({ kind: "repo", repo: "acme/web" });
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "all"], {
      prs: [webOlder, webNewer, api],
      viewer,
    });
    client.setQueryData<PRListResponse>(pendingListQueryKey("all"), {
      prs: [webOlder, webNewer, { ...api, updatedAt: "2026-06-15T15:00:00Z" }],
      viewer,
    });
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
    await screen.findByRole("grid");

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Web newer")).toBeDefined();
  });

  test("a repository scope counts pending changes inside it", async () => {
    const webOlder = makePR({
      repo: "acme/web",
      number: 1,
      title: "Web older",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const webNewer = makePR({
      repo: "acme/web",
      number: 2,
      title: "Web newer",
      updatedAt: "2026-06-15T11:00:00Z",
    });
    const api = makePR({
      repo: "acme/api",
      number: 3,
      title: "API change",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    const viewer = { login: "viewer", name: "Viewer" };
    useUIStore.getState().openPRScope({ kind: "repo", repo: "acme/web" });
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "all"], {
      prs: [webOlder, webNewer, api],
      viewer,
    });
    client.setQueryData<PRListResponse>(pendingListQueryKey("all"), {
      prs: [
        { ...webOlder, updatedAt: "2026-06-15T12:00:00Z" },
        webNewer,
        { ...api, updatedAt: "2026-06-15T15:00:00Z" },
      ],
      viewer,
    });
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
    await screen.findByRole("grid");

    expect(screen.getByRole("status").textContent).toContain("2 PRs changed");
    expect(screen.getByRole("button", { name: "Update list" })).toBeDefined();
    expect(screen.getByText("Web newer")).toBeDefined();
  });

  test("the combined deck offers Update list when only a repository scope holds a change", async () => {
    const webParent = makePR({
      repo: "acme/web",
      number: 20,
      title: "Web parent",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/shared",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const apiParent = makePR({
      repo: "acme/api",
      number: 21,
      title: "API parent",
      headRepo: "acme/web",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/shared",
      baseBranch: "main",
      defaultBranch: "main",
      updatedAt: "2026-06-15T10:00:00Z",
    });
    const webChild = makePR({
      repo: "acme/web",
      number: 22,
      title: "Web child",
      author: "viewer",
      viewerLogin: "viewer",
      branch: "feat/child",
      baseBranch: "feat/shared",
      defaultBranch: "main",
      updatedAt: "2026-06-15T11:00:00Z",
    });
    const viewer = { login: "viewer", name: "Viewer" };
    const accepted: PRListResponse = {
      prs: [webParent, apiParent, webChild],
      viewer,
      incompleteRepos: [{ repo: "acme/web", status: "failed" }],
    };
    useUIStore.getState().openPRScope({ kind: "all" });
    const client = createTestQueryClient();
    client.setQueryData(prListQueryKey("all"), {
      ...accepted,
      layout: accepted,
    });
    client.setQueryData<PRListResponse>(pendingListQueryKey("all"), {
      prs: [webParent, apiParent, webChild],
      viewer,
    });
    renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
    await screen.findByRole("grid");

    expect(screen.getByRole("status").textContent).toContain("1 PR changed");
    getPRs.mockImplementation(async () => ({
      prs: [webParent, apiParent, webChild],
      viewer,
    }));
    fireEvent.click(screen.getByRole("button", { name: "Update list" }));
    await waitFor(() =>
      expect(client.getQueryData(pendingListQueryKey("all"))).toBeNull(),
    );
    expect(
      client.getQueryData<PRListResponse>(prListQueryKey("all"))
        ?.incompleteRepos,
    ).toBeUndefined();
  });

  test("Update list refreshes from GitHub and clears the staged snapshot", async () => {
    const client = createTestQueryClient();
    client.setQueryData(prListQueryKey("all"), listResponse());
    const snapshot = listResponse([newest]);
    client.setQueryData(pendingListQueryKey("all"), snapshot);
    getPRs.mockImplementation(async () => snapshot);
    const { unmount } = renderWithQuery(
      <PRList tabID="all" tabLabel="All open" />,
      { client },
    );
    fireEvent.click(screen.getByRole("button", { name: "Update list" }));
    await waitFor(() =>
      expect(client.getQueryData(pendingListQueryKey("all"))).toBeNull(),
    );
    expect(getPRs).toHaveBeenCalledWith({
      tab: "all",
      repo: null,
      refresh: true,
    });
    unmount();
    expect(client.getQueryData(prListQueryKey("all"))).toEqual(snapshot);
  });

  test("a poll verifies missing rows before coloring them and keeps them until Update list", async () => {
    const client = createTestQueryClient();
    client.setQueryData(prListQueryKey("all"), listResponse());
    getPRs.mockImplementation(async () => listResponse([oldest]));
    getPR.mockImplementation(async ({ number }) => {
      return {
        pr: number === middle.number ? { ...middle, state: "merged" } : newest,
      };
    });
    const focus = document.hasFocus;
    document.hasFocus = () => true;
    jest.useFakeTimers();
    try {
      renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BASE_MS);
      });
      await act(async () => {
        jest.advanceTimersByTime(5);
      });
      // Flush the independent detail verification after the list notification.
      await act(async () => {
        jest.advanceTimersByTime(5);
      });
      expect(screen.getByRole("img", { name: "Merged" })).toBeDefined();
      expect(
        screen.getByRole("img", { name: "Ready for review" }),
      ).toBeDefined();
      expect(screen.getAllByRole("gridcell")).toHaveLength(3);
      fireEvent.click(screen.getByRole("button", { name: "Update list" }));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      act(() => jest.advanceTimersByTime(200));
      expect(screen.getAllByRole("gridcell")).toHaveLength(1);
    } finally {
      jest.useRealTimers();
      document.hasFocus = focus;
    }
  });

  test("a reordered poll waits for Update list and accepts with a refresh", async () => {
    getPRs.mockImplementation(async () => listResponse());
    const originalHasFocus = document.hasFocus.bind(document);
    document.hasFocus = () => true;
    jest.useFakeTimers();
    try {
      const client = createTestQueryClient();
      client.setQueryData(["prs", null, "all"], listResponse());
      renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
      expect(screen.getByRole("grid")).toBeDefined();

      const bumped = {
        ...middle,
        title: "Middle change updated",
        updatedAt: "2026-06-15T12:00:00Z",
      };
      getPRs.mockImplementation(async () =>
        listResponse([newest, bumped, oldest]),
      );
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BASE_MS);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      act(() => jest.advanceTimersByTime(1));

      expect(getPRs).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status").textContent).toContain("2 PRs changed");
      const rows = screen.getAllByRole("gridcell");
      expect(rows[0].textContent).toContain("Newest change");
      expect(rows[1].textContent).toContain("Middle change updated");

      fireEvent.click(screen.getByRole("button", { name: "Update list" }));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      act(() => jest.advanceTimersByTime(200));

      expect(screen.queryByRole("status")).toBeNull();
      const reordered = screen.getAllByRole("gridcell");
      expect(reordered[0].textContent).toContain("Middle change");
      expect(reordered[1].textContent).toContain("Newest change");
      expect(getPRs).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
      document.hasFocus = originalHasFocus;
    }
  });

  test("a vanished cursor row clears the cursor instead of handing Enter to its neighbor", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    const grid = screen.getByRole("grid");
    const rows = within(grid).getAllByRole("gridcell");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(grid.getAttribute("aria-activedescendant")).toBe(rows[1].id);

    let resolve!: (response: PRListResponse) => void;
    getPRs.mockImplementation(
      () =>
        new Promise<PRListResponse>((done) => {
          resolve = done;
        }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );
    act(() => resolve(listResponse([newest, oldest])));

    await waitFor(() =>
      expect(
        within(screen.getByRole("grid")).getAllByRole("gridcell"),
      ).toHaveLength(2),
    );
    expect(
      screen.getByRole("grid").getAttribute("aria-activedescendant"),
    ).toBeNull();
    fireEvent.keyDown(screen.getByRole("grid"), { key: "Enter" });
    expect(useUIStore.getState().selectedPR).toBeNull();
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

  test("an active detail action pauses the list's live refresh", () => {
    getPRs.mockImplementation(async () => listResponse());
    const originalHasFocus = document.hasFocus.bind(document);
    document.hasFocus = () => true;
    jest.useFakeTimers();
    try {
      const client = createTestQueryClient();
      client.setQueryData(["prs", null, "all"], listResponse());
      useUIStore.setState({ prActionActive: true });
      renderWithQuery(<PRList tabID="all" tabLabel="All open" />, { client });
      expect(screen.getByRole("grid")).toBeDefined();

      act(() => {
        jest.advanceTimersByTime(LIVE_BASE_MS * 2);
      });
      expect(getPRs).toHaveBeenCalledTimes(0);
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

  function rowNumber(row: HTMLElement) {
    // Linked target numbers follow the row's own PR number.
    return within(row).getAllByText(/#\d+$/)[0].textContent;
  }

  function renderMine(aggregate = false) {
    useUIStore
      .getState()
      .openPRScope(
        aggregate ? { kind: "all" } : { kind: "repo", repo: base.repo },
      );
    return renderWithQuery(<PRList tabID="mine" tabLabel="My PRs" />);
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
    expect(within(grid).queryAllByLabelText(/Based on/)).toHaveLength(2);

    rerender(<PRList tabID="mine" tabLabel="My PRs" />);
    await screen.findAllByText("Loading…");
    expect(screen.queryAllByLabelText(/Based on/)).toHaveLength(0);
  });

  test("branches share one base and show direct targets in keyboard order", async () => {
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
    renderMine(true);
    const grid = await screen.findByRole("grid");
    const rows = within(grid).getAllByRole("gridcell");
    expect(rows.map(rowNumber)).toEqual(["#130", "#129", "#131", "#127"]);
    expect(
      rows.map((row) => within(row).queryByLabelText(/Based on/)?.textContent),
    ).toEqual(["#129", "#127", "#127", undefined]);
    expect(
      within(grid).getByRole("button", { name: /acme\/api 4/ }),
    ).toBeDefined();
    fireEvent.click(rows[2]);
    expect(rows[2].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(grid.getAttribute("aria-activedescendant")).toBe(rows[3].id);
    expect(rows[3].getAttribute("aria-selected")).toBe("true");
    expect(rows[2].getAttribute("aria-selected")).toBe("false");
  });

  test("sorts expanded stacks by their newest member across priorities", async () => {
    const solo = {
      ...base,
      number: 201,
      branch: "solo",
      checkStatus: "failure" as const,
      updatedAt: "2026-06-15T14:00:00Z",
    };
    const newest = { ...middle, updatedAt: "2026-06-15T15:00:00Z" };
    mockList(linkedResponse([solo, tip, newest, base]));
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).getAllByRole("gridcell").map(rowNumber)).toEqual([
      "#130",
      "#129",
      "#127",
      "#201",
    ]);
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
    expect(label.textContent).toBe("#127, acme/web#127");
  });

  test("stack disclosure is separate from row selection", async () => {
    const blocked = { ...middle, checkStatus: "failure" as const };
    mockList(linkedResponse([tip, blocked, base]));
    renderMine();

    const grid = await screen.findByRole("grid");
    const b = within(grid)
      .getByTitle(middle.title)
      .closest<HTMLElement>('[role="gridcell"]')!;
    expect(b.getAttribute("aria-selected")).toBe("false");
    expect(
      within(grid).getByRole("button", { name: /Collapse stack of 3/ }),
    ).toBeDefined();
    expect(within(b).getByLabelText("Based on acme/api#127")).toBeDefined();
    expect(within(grid).queryByText("Ready")).toBeNull();
    expect(screen.queryByRole("button", { name: /Ready/ })).toBeNull();
  });

  test("muted stack members remain selectable in the filtered list", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");

    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "Tip change" },
    });

    await waitFor(() =>
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(3),
    );
    expect(
      within(grid)
        .getAllByRole("gridcell")
        .map((row) => row.classList.contains("text-fg-muted")),
    ).toEqual([false, true, true]);
    fireEvent.click(within(grid).getByTitle(base.title));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#127");
  });

  test("large stacks collapse to a summary and keyboard navigation skips hidden rows", async () => {
    const chain = Array.from({ length: 10 }, (_, i) => ({
      ...base,
      number: i + 1,
      branch: "step-" + i,
      baseBranch: i === 0 ? "main" : "step-" + (i - 1),
    }));
    mockList(
      linkedResponse(
        chain.map((pr, i) => ({
          ...pr,
          checkStatus: i === 1 ? "failure" : i === 2 ? "pending" : "success",
          reviewState: i === 3 ? "changes_requested" : "none",
        })),
      ),
    );
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(1);
    expect(within(grid).getByText("1 failing")).toBeDefined();
    expect(within(grid).getByText("1 pending")).toBeDefined();
    expect(within(grid).getByText("1 with changes requested")).toBeDefined();
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    const rows = within(grid).getAllByRole("gridcell");
    expect(rows.map(rowNumber)).toEqual([
      "#10",
      "#9",
      "#8",
      "#7",
      "#6",
      "#5",
      "#4",
      "#3",
      "#2",
      "#1",
    ]);
    expect(within(grid).queryAllByLabelText(/Based on/)).toHaveLength(9);
    fireEvent.keyDown(grid, { key: "Home" });
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(1);
    expect(grid.getAttribute("aria-activedescendant")).toBe(rows[9].id);
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(useUIStore.getState().selectedPR).toBe("acme/api#1");
  });

  test("search reveals a manually folded path and clearing restores the fold", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    fireEvent.click(
      within(grid).getByRole("button", { name: /Collapse stack/ }),
    );
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    const input = screen.getByLabelText("Search pull requests");
    fireEvent.change(input, { target: { value: "Tip change" } });
    await waitFor(() =>
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(3),
    );
    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() =>
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(1),
    );
  });

  test("a refresh across the four-PR threshold keeps an open stack visible", async () => {
    const four = [
      base,
      middle,
      tip,
      { ...middle, number: 131, branch: "side" },
    ];
    mockList(linkedResponse(four));
    const { client } = renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(4);
    client.setQueryData(
      ["prs", null, "mine"],
      linkedResponse([...four, { ...middle, number: 132, branch: "next" }]),
    );
    await waitFor(() =>
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(5),
    );
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    client.setQueryData(["prs", null, "mine"], linkedResponse(four));
    await within(grid).findByRole("button", { name: /Expand stack of 4/ });
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(1);
  });

  test("diamond stacks connect the side branch to its base", async () => {
    const one = { ...base, number: 1, branch: "one", baseBranch: "main" };
    const two = { ...middle, number: 2, branch: "two", baseBranch: "one" };
    const three = { ...tip, number: 3, branch: "three", baseBranch: "two" };
    const four = {
      ...tip,
      number: 4,
      title: "Side branch",
      branch: "four",
      baseBranch: "one",
    };
    mockList(linkedResponse([one, two, three, four]));
    renderMine();
    const grid = await screen.findByRole("grid");
    const rows = within(grid).getAllByRole("gridcell");
    expect(rows.map(rowNumber)).toEqual(["#3", "#2", "#4", "#1"]);
    expect(
      rows.map((row) => within(row).queryByLabelText(/Based on/)?.textContent),
    ).toEqual(["#2", "#1", "#1", undefined]);
    fireEvent.mouseOver(rows[0]);
    expect(rows[0].classList).toContain("rounded-t-sm");
    expect(rows[1].classList).toContain("rounded-b-sm");
    expect(rows[1].classList).toContain("bg-raised/65");
    fireEvent.mouseOver(rows[1]);
    expect(rows[1].classList).toContain("rounded-sm");
    expect(rows[3].classList).toContain("rounded-sm");
    expect(rows[3].classList).toContain("bg-raised/65");
    expect(rows[2].classList).not.toContain("bg-raised/65");
    fireEvent.click(within(rows[1]).getByLabelText("Based on acme/api#1"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#1");
    expect(grid.getAttribute("aria-activedescendant")).toBe(rows[3].id);
    fireEvent.mouseOver(rows[2]);
    expect(rows[2].classList).toContain("rounded-sm");
    expect(rows[3].classList).toContain("rounded-sm");
    expect(rows[3].classList).toContain("bg-accent/10");
    expect(rows[3].classList).not.toContain("bg-raised/65");
  });

  test("stack members keep the target label when their target is not adjacent", async () => {
    const one = { ...base, number: 1, branch: "one", baseBranch: "main" };
    const two = { ...middle, number: 2, branch: "two", baseBranch: "one" };
    const three = { ...tip, number: 3, branch: "three", baseBranch: "two" };
    const four = {
      ...tip,
      number: 4,
      title: "Side branch",
      branch: "four",
      baseBranch: "one",
    };
    const five = {
      ...tip,
      number: 5,
      title: "Last branch",
      branch: "five",
      baseBranch: "one",
    };
    mockList(linkedResponse([one, two, three, four, five]));
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(1);
    fireEvent.click(
      within(grid).getByRole("button", { name: /Expand stack of 5/ }),
    );
    expect(useUIStore.getState().selectedPR).toBeNull();
    const rows = within(grid).getAllByRole("gridcell");
    expect(rows.map(rowNumber)).toEqual(["#3", "#2", "#4", "#5", "#1"]);
    expect(
      rows.map((row) => within(row).queryByLabelText(/Based on/)?.textContent),
    ).toEqual(["#2", "#1", "#1", "#1", undefined]);

    fireEvent.click(
      screen.getByRole("button", { name: "Search pull requests" }),
    );
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "Stack base change" },
    });
    await waitFor(() =>
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(5),
    );
    const muted = within(grid).getAllByRole("gridcell")[1];
    expect(muted.classList).toContain("text-fg-muted");
    expect(
      within(within(muted).getByLabelText("Based on acme/api#1")).getByText(
        "#1",
      ).className,
    ).toContain("text-fg-muted");
  });

  test("capped results retain direct targets without grouping", async () => {
    mockList({
      ...linkedResponse(),
      incompleteRepos: [{ repo: base.repo, status: "capped" }],
    });
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).queryByLabelText("Based on main")).toBeNull();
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
    expect(within(grid).getByTitle("Targets main").textContent).toBe("main");
  });

  test("stack target labels leave pointer and keyboard navigation on the row", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    fireEvent.keyDown(grid, { key: "Home" });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    const target = within(grid).getByLabelText("Based on acme/api#129");
    expect(target.tagName).toBe("BUTTON");
    expect(target.tabIndex).toBe(0);
    expect(fireEvent.keyDown(grid, { key: "ArrowRight" })).toBe(true);
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(useUIStore.getState().selectedPR).toBe("acme/api#129");
    fireEvent.click(within(grid).getByTitle(tip.title));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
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
      expect(within(grid).queryByLabelText(/Based on/)).toBeNull();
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
      reviewState: "changes_requested",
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
    expect(timestamp.textContent).toBe("18h ago");
    expect(timestamp.getAttribute("datetime")).toBe(failing.updatedAt);
    expect(
      within(row).getByRole("img", { name: "Checks failing" }),
    ).toBeDefined();
    expect(
      within(row).getByRole("img", { name: "Changes requested" }),
    ).toBeDefined();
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
    expect(within(grid).getAllByRole("gridcell").map(rowNumber)).toEqual([
      "#130",
      "#129",
      "#127",
    ]);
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
    expect(within(grid).queryByLabelText("Based on main")).toBeNull();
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
    expect(label.textContent).toBe("#111, #110");
  });

  test("PR rows keep repository hover styles until selected", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    const rows = within(grid).getAllByRole("gridcell");
    for (const row of rows) {
      expect(row.classList).toContain("rounded-sm");
      expect(row.classList).toContain("hover:bg-raised");
      expect(row.classList).toContain("hover:text-fg");
    }
    expect(
      within(rows[0]).getByLabelText("Based on acme/api#129"),
    ).toBeDefined();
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
    for (const row of screen.getAllByRole("gridcell")) {
      expect(row.classList.contains("inset-ring")).toBe(row === selected);
      expect(row.className).not.toContain("before:bg-");
    }
  });
});
