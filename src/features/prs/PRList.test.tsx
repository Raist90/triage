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

const initialUIState = useUIStore.getState();

beforeEach(() => {
  useUIStore.setState(initialUIState, true);
  // The snapshot is taken at module load; an earlier test file in the same
  // process may have left a selection behind.
  useUIStore.setState({ selectedPR: null, detailOpen: false });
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
  const result = renderWithQuery(
    <PRList tabID="all" tabLabel="All open" repo={null} />,
  );
  await screen.findByRole("grid");
  return result;
}

describe("PRList", () => {
  test("shows review progress and blockers under draft PR titles", async () => {
    const draft = { ...oldest, mergeable: "conflicting" as const };
    getPRs.mockImplementation(async () => ({
      ...listResponse([draft]),
      ownerSummaries: {
        [`${draft.repo.toLowerCase()}#${draft.number}`]: {
          progress: { status: "absent" },
        },
      },
    }));

    renderWithQuery(
      <PRList tabID="mine" tabLabel="My PRs" repo={draft.repo} />,
    );
    const row = await screen.findByRole("gridcell");
    expect(row.closest("section")?.textContent).toContain("Your drafts");
    expect(
      within(row).getByText("Merge conflicts · Needs first pass"),
    ).toBeDefined();
  });

  test("shows incomplete My PRs coverage with no loaded rows", async () => {
    getPRs.mockImplementation(async () => ({
      ...listResponse([]),
      incompleteRepos: [{ repo: "acme/api", status: "failed" }],
    }));
    renderWithQuery(<PRList tabID="mine" tabLabel="My PRs" repo={null} />);
    const coverage = await screen.findByText("Partial results · 1 incomplete");
    fireEvent.click(coverage);
    expect(screen.getByText("acme/api")).toBeDefined();
    expect(screen.getAllByText("0 loaded")).toHaveLength(2);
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
    expect(within(rows[2]).getByText("draft")).toBeDefined();
    expect(getPRs).toHaveBeenCalledWith({
      tab: "all",
      repo: null,
      refresh: false,
    });
  });

  test("all open keeps needs-you rows inside their bucket", async () => {
    const needsYou = makePR({
      number: 7,
      title: "Needs a look",
      author: "octocat",
      reviewRequested: true,
    });
    getPRs.mockImplementation(async () => listResponse([needsYou, middle]));

    renderWithQuery(<PRList tabID="all" tabLabel="All open" repo={null} />);
    await screen.findByRole("grid");

    const rows = screen.getAllByRole("gridcell");
    expect(rows[0].textContent).toContain("Needs a look");
    expect(rows[0].closest("section")?.textContent).toContain("Needs you");
    expect(rows[0].textContent).not.toContain("Needs you");
  });

  test("j moves the cursor without opening; Enter opens", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    const listbox = screen.getByRole("grid");
    fireEvent.keyDown(listbox, { key: "j" });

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

  test("k stops at the first row instead of wrapping", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    const listbox = screen.getByRole("grid");
    fireEvent.keyDown(listbox, { key: "k" });

    const rows = screen.getAllByRole("gridcell");
    expect(listbox.getAttribute("aria-activedescendant")).toBe(rows[0].id);
    expect(useUIStore.getState().selectedPR).toBeNull();

    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(useUIStore.getState().selectedPR).toBe("acme/web#2");
    expect(getPR).not.toHaveBeenCalled();
  });

  test("/ opens search and narrows the list without a new request", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    const callCount = getPRs.mock.calls.length;

    fireEvent.keyDown(screen.getByRole("grid"), { key: "/" });
    const search = screen.getByLabelText("Search pull requests");
    fireEvent.change(search, { target: { value: "middle" } });

    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(1),
    );
    expect(screen.getByText("Middle change")).toBeDefined();
    expect(getPRs.mock.calls.length).toBe(callCount);
  });

  test("f still opens filters when the search empties the list", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    fireEvent.keyDown(screen.getByRole("grid"), { key: "/" });
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "no-such-pr" },
    });

    const empty = await screen.findByRole("group", {
      name: "All open pull requests",
    });
    fireEvent.keyDown(empty, { key: "f" });

    expect(
      await screen.findByRole("checkbox", { name: "Hide drafts" }),
    ).toBeDefined();
  });

  test("keys stay inert while a placeholder load is on screen", async () => {
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "all"], listResponse());
    getPRs.mockImplementation(() => new Promise<PRListResponse>(() => {}));

    const { rerender } = renderWithQuery(
      <PRList tabID="all" tabLabel="All open" repo={null} />,
      { client },
    );
    expect(await screen.findAllByRole("gridcell")).toHaveLength(3);

    // A new tab keeps the old rows in `data` while the skeleton renders.
    rerender(<PRList tabID="mine" tabLabel="My PRs" repo={null} />);
    await screen.findAllByText("Loading…");

    const surface = screen.getByRole("group", {
      name: "My PRs pull requests",
    });
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);
    expect(surface.getAttribute("aria-activedescendant")).toBeNull();

    act(() => useUIStore.setState({ selectedPR: null }));
    fireEvent.keyDown(surface, { key: "j" });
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

    renderWithQuery(<PRList tabID="all" tabLabel="All open" repo={null} />, {
      client,
    });
    await screen.findByText(/Can’t load pull requests/);

    const surface = screen.getByRole("group", {
      name: "All open pull requests",
    });
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);
    expect(surface.getAttribute("aria-activedescendant")).toBeNull();

    act(() => useUIStore.setState({ selectedPR: null }));
    fireEvent.keyDown(surface, { key: "j" });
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

  test("j stops at the last row and Enter opens it once", async () => {
    getPRs.mockImplementation(async () => listResponse());
    const { client } = await renderList();
    // A stale detail under the last row is re-read once, when Enter opens it.
    client.setQueryData(["pr", "acme/web", 3], {
      pr: { ...oldest, headSHA: "oldsha" },
    });

    const listbox = screen.getByRole("grid");
    const options = screen.getAllByRole("gridcell");
    fireEvent.keyDown(listbox, { key: "j" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe(options[1].id);
    fireEvent.keyDown(listbox, { key: "j" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe(options[2].id);
    expect(useUIStore.getState().selectedPR).toBeNull();

    fireEvent.keyDown(listbox, { key: "Enter" });
    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/web#3"),
    );
    await waitFor(() => expect(getPR).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(listbox, { key: "j" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe(options[2].id);
  });

  test("Escape clears selection but keeps the cursor", () => {
    getPRs.mockImplementation(async () => listResponse());
    const client = createTestQueryClient();
    client.setQueryData(["prs", null, "all"], listResponse());
    useUIStore.setState({ selectedPR: "acme/web#2", detailOpen: true });
    renderWithQuery(<PRList tabID="all" tabLabel="All open" repo={null} />, {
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

    fireEvent.keyDown(screen.getByRole("grid"), { key: "f" });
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
      renderWithQuery(<PRList tabID="all" tabLabel="All open" repo={null} />, {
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

  test("shows the repo only when the list spans repositories", async () => {
    getPRs.mockImplementation(async () => listResponse());
    const first = renderWithQuery(
      <PRList tabID="all" tabLabel="All open" repo={null} />,
    );
    const rows = await screen.findAllByRole("gridcell");
    expect(within(rows[0]).getByText("acme/web")).toBeDefined();

    first.unmount();
    renderWithQuery(<PRList tabID="all" tabLabel="All open" repo="acme/web" />);
    const scopedRows = await screen.findAllByRole("gridcell");
    expect(within(scopedRows[0]).queryByText("acme/web")).toBeNull();
  });

  test("an empty response renders the empty state", async () => {
    getPRs.mockImplementation(async () => listResponse([]));
    renderWithQuery(<PRList tabID="all" tabLabel="All open" repo={null} />);

    expect(
      await screen.findByText(/No pull requests in All open/),
    ).toBeDefined();
  });
});

describe("PRList linked groups", () => {
  const mergeable = {
    author: "viewer",
    reviewState: "none" as const,
    checkStatus: "success" as const,
    mergeable: "mergeable" as const,
    mergeStateStatus: "clean" as const,
  };
  const anchor = makePR({
    repo: "acme/api",
    number: 130,
    title: "Anchor change",
    branch: "feature-base",
    baseBranch: "main",
    updatedAt: "2026-06-15T12:00:00Z",
    ...mergeable,
  });
  const child = makePR({
    repo: "acme/api",
    number: 129,
    title: "Child change",
    branch: "feature-middle",
    baseBranch: "feature-base",
    updatedAt: "2026-06-15T11:00:00Z",
    ...mergeable,
  });
  const grandchild = makePR({
    repo: "acme/api",
    number: 127,
    title: "Stack tip",
    branch: "feature-tip",
    baseBranch: "feature-middle",
    updatedAt: "2026-06-15T10:00:00Z",
    ...mergeable,
  });
  const linkedResponse = (
    prs = [anchor, child, grandchild],
  ): PRListResponse => ({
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

  function renderMine() {
    return renderWithQuery(
      <PRList tabID="mine" tabLabel="My PRs" repo={null} />,
    );
  }

  test("a collapsed group renders its anchor, pill and stacked edge", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    const rows = screen.getAllByRole("gridcell");
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("Anchor change");
    expect(rows[0].textContent).toContain("3 linked");
    expect(rows[0].closest(".linked-frame-collapsed")).not.toBeNull();
    expect(rows[0].querySelector("button")?.getAttribute("aria-expanded")).toBe(
      "false",
    );
    const toggle = within(rows[0]).getByRole("button", {
      name: "3 linked pull requests, collapsed",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBeNull();
    const bucket = rows[0].closest("section");
    expect(within(bucket as HTMLElement).getByText("3")).toBeDefined();
    expect(useUIStore.getState().selectedPR).toBeNull();
  });

  test("clicking the collapsed row expands and selects the anchor", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(screen.getAllByRole("gridcell")[0]);

    const rows = screen.getAllByRole("gridcell");
    expect(rows).toHaveLength(3);
    const frame = rows[0].closest(".linked-frame-expanded");
    expect(frame).not.toBeNull();
    for (const child of rows.slice(1)) {
      expect(child.classList.contains("linked-frame-child")).toBe(true);
      expect(frame).toBe(
        child.closest(".linked-frame-members")?.parentElement ?? null,
      );
    }
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Anchor change"),
      expect.stringContaining("Stack tip"),
      expect.stringContaining("Child change"),
    ]);
    expect(rows[0].querySelector("button")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
    const toggle = within(rows[0]).getByRole("button", {
      name: "3 linked pull requests, expanded",
    });
    const membersId = toggle.getAttribute("aria-controls");
    expect(membersId).toBeTruthy();
    expect(document.getElementById(membersId ?? "")).toBe(
      rows[1].closest(".linked-frame-members"),
    );
    expect(rows[1].getAttribute("aria-expanded")).toBeNull();
    expect(rows[2].getAttribute("aria-expanded")).toBeNull();
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
  });

  test("a linked child keeps its own reason, dimming and severity rail", async () => {
    const blockedAnchor = makePR({
      repo: "acme/api",
      number: 130,
      title: "Blocked anchor",
      branch: "feature-base",
      baseBranch: "main",
      updatedAt: "2026-06-15T12:00:00Z",
      ...mergeable,
      reviewState: "changes_requested",
    });
    const waitingChild = makePR({
      repo: "acme/api",
      number: 129,
      title: "Waiting child",
      branch: "feature-middle",
      baseBranch: "feature-base",
      updatedAt: "2026-06-15T11:00:00Z",
      ...mergeable,
      checkStatus: "pending",
    });
    mockList({
      prs: [blockedAnchor, waitingChild],
      viewer: { login: "viewer", name: "Viewer" },
      ownerSummaries: {
        "acme/api#130": { progress: { status: "current" } },
        "acme/api#129": { progress: { status: "current" } },
      },
    });
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(
      screen.getByRole("button", { name: /linked pull requests/ }),
    );

    const rows = screen.getAllByRole("gridcell");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Blocked anchor");
    expect(rows[0].textContent).toContain("Changes requested");
    expect(rows[0].className).toContain("before:bg-danger");
    expect(rows[1].textContent).toContain("Waiting child");
    expect(rows[1].textContent).toContain("Checks running");
    expect(rows[1].className).toContain("before:bg-line");
    expect(rows[1].className).not.toContain("before:bg-danger");
  });

  test("the pill toggles expansion without changing selection", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    const pill = screen.getByText("3 linked");
    fireEvent.click(pill);
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);
    expect(useUIStore.getState().selectedPR).toBeNull();

    fireEvent.click(screen.getByText("3 linked"));
    expect(screen.getAllByRole("gridcell")).toHaveLength(1);
    expect(useUIStore.getState().selectedPR).toBeNull();
  });

  test("selecting a child then collapsing moves selection to the anchor", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(screen.getAllByRole("gridcell")[0]);
    fireEvent.click(screen.getByText("Child change"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#129");

    fireEvent.click(screen.getByText("3 linked"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
    expect(screen.getAllByRole("gridcell")).toHaveLength(1);
  });

  test("a selected child on mount keeps its group expanded", async () => {
    useUIStore.setState({
      selectedPR: "acme/api#129",
      detailOpen: true,
      activeTabID: "mine",
    });
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);
    expect(screen.getByText("Child change")).toBeDefined();
  });

  test("keyboard cursor skips hidden members and arrows expand and collapse", async () => {
    const other = makePR({
      repo: "acme/worker",
      number: 8,
      title: "Unrelated change",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    // Another row so moving past the collapsed group has somewhere to land.
    mockList(linkedResponse([...linkedResponse().prs, other]));
    renderMine();
    await screen.findByRole("grid");
    const listbox = screen.getByRole("grid");
    expect(screen.getAllByRole("gridcell")).toHaveLength(2);

    fireEvent.keyDown(listbox, { key: "j" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe(
      screen.getAllByRole("gridcell")[1].id,
    );

    fireEvent.keyDown(listbox, { key: "k" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe(
      screen.getAllByRole("gridcell")[0].id,
    );
    fireEvent.keyDown(listbox, { key: "ArrowRight" });
    expect(screen.getAllByRole("gridcell")).toHaveLength(4);
    expect(useUIStore.getState().selectedPR).toBeNull();

    fireEvent.keyDown(listbox, { key: "ArrowLeft" });
    expect(screen.getAllByRole("gridcell")).toHaveLength(2);
  });

  test("Enter on a collapsed anchor expands and selects it", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    const listbox = screen.getByRole("grid");
    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
  });

  test("a refreshed membership starts collapsed under its new key", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(screen.getByText("3 linked"));
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);

    const newAnchor = makePR({
      ...child,
      title: "Child change",
      ...mergeable,
    });
    getPRs.mockImplementation(async () =>
      linkedResponse([newAnchor, grandchild]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(1),
    );
    expect(screen.getAllByRole("gridcell")[0].textContent).toContain(
      "2 linked",
    );
  });

  test("a selected child survives a membership refresh that re-anchors the group", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(
      screen.getByRole("button", { name: /linked pull requests/ }),
    );
    fireEvent.click(screen.getByText("Stack tip"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#127");

    const newAnchor = makePR({
      ...child,
      title: "Child change",
      ...mergeable,
    });
    getPRs.mockImplementation(async () =>
      linkedResponse([newAnchor, grandchild]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(2),
    );
    const rows = screen.getAllByRole("gridcell");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Child change"),
      expect.stringContaining("Stack tip"),
    ]);
    expect(rows[0].querySelector("button")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(rows[1].getAttribute("aria-selected")).toBe("true");
    expect(useUIStore.getState().selectedPR).toBe("acme/api#127");
  });

  test("a selected child becoming the anchor keeps the selection", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(
      screen.getByRole("button", { name: /linked pull requests/ }),
    );
    fireEvent.click(screen.getByText("Child change"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#129");

    const newAnchor = makePR({
      ...child,
      title: "Child change",
      ...mergeable,
    });
    getPRs.mockImplementation(async () =>
      linkedResponse([newAnchor, grandchild]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(1),
    );
    const row = screen.getAllByRole("gridcell")[0];
    expect(row.textContent).toContain("Child change");
    expect(row.textContent).toContain("2 linked");
    expect(row.getAttribute("aria-selected")).toBe("true");
    expect(row.querySelector("button")?.getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(useUIStore.getState().selectedPR).toBe("acme/api#129");
  });

  test("a selected anchor keeps its group open across a membership refresh", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(screen.getAllByRole("gridcell")[0]);
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);

    getPRs.mockImplementation(async () => linkedResponse([anchor, child]));
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(2),
    );
    const rows = screen.getAllByRole("gridcell");
    expect(rows[0].getAttribute("aria-selected")).toBe("true");
    expect(rows[0].querySelector("button")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(rows[0].querySelector("button")?.getAttribute("aria-label")).toBe(
      "2 linked pull requests, expanded",
    );
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
  });

  test("filtering out a selected linked child keeps the selection", async () => {
    const sibling = makePR({
      repo: "acme/api",
      number: 128,
      title: "Sibling change",
      branch: "feature-sibling",
      baseBranch: "feature-base",
      updatedAt: "2026-06-15T10:30:00Z",
      ...mergeable,
    });
    const hiddenChild = makePR({
      ...child,
      title: "Selected item",
    });
    mockList({
      prs: [anchor, hiddenChild, sibling],
      viewer: { login: "viewer", name: "Viewer" },
      ownerSummaries: {
        "acme/api#130": { progress: { status: "current" } },
        "acme/api#129": { progress: { status: "current" } },
        "acme/api#128": { progress: { status: "current" } },
      },
    });
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(
      screen.getByRole("button", { name: /linked pull requests/ }),
    );
    fireEvent.click(screen.getByText("Selected item"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#129");

    fireEvent.keyDown(screen.getByRole("grid"), { key: "/" });
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "change" },
    });

    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(1),
    );
    expect(useUIStore.getState().selectedPR).toBe("acme/api#129");
  });

  test("a stale collapse override does not hide a selected child", async () => {
    const sibling = makePR({
      repo: "acme/api",
      number: 128,
      title: "Sibling change",
      branch: "feature-sibling",
      baseBranch: "feature-base",
      updatedAt: "2026-06-15T10:30:00Z",
      ...mergeable,
    });
    const hiddenChild = makePR({
      ...child,
      title: "Hidden item",
    });
    mockList({
      prs: [anchor, hiddenChild, sibling],
      viewer: { login: "viewer", name: "Viewer" },
      ownerSummaries: {
        "acme/api#130": { progress: { status: "current" } },
        "acme/api#129": { progress: { status: "current" } },
        "acme/api#128": { progress: { status: "current" } },
      },
    });
    renderMine();
    await screen.findByRole("grid");
    // Collapse the full group, leaving a false override under its key.
    fireEvent.click(screen.getByText("3 linked"));
    fireEvent.click(screen.getByText("3 linked"));
    expect(screen.getAllByRole("gridcell")).toHaveLength(1);

    fireEvent.keyDown(screen.getByRole("grid"), { key: "/" });
    const search = screen.getByLabelText("Search pull requests");
    fireEvent.change(search, { target: { value: "change" } });
    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(1),
    );

    fireEvent.click(screen.getByText("2 linked"));
    fireEvent.click(screen.getByText("Sibling change"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#128");

    fireEvent.change(search, { target: { value: "" } });
    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(3),
    );
    expect(useUIStore.getState().selectedPR).toBe("acme/api#128");
    const selected = screen
      .getAllByRole("gridcell")
      .find((row) => row.getAttribute("aria-selected") === "true");
    expect(selected?.textContent).toContain("Sibling change");
  });

  test("disclosure button keeps focus across expand and collapse", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    const expand = screen.getByRole("button", {
      name: /linked pull requests/,
    });
    expand.focus();
    fireEvent.click(expand);
    const collapse = screen.getByRole("button", {
      name: /linked pull requests/,
    });
    expect(collapse).toBe(expand);
    expect(document.activeElement).toBe(collapse);
    fireEvent.click(collapse);
    const expandAgain = screen.getByRole("button", {
      name: /linked pull requests/,
    });
    expect(expandAgain).toBe(expand);
    expect(document.activeElement).toBe(expandAgain);
  });

  test("a selected anchor merging while filtered selects the visible stack tip", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(screen.getByText("Anchor change"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");

    fireEvent.keyDown(screen.getByRole("grid"), { key: "/" });
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "Stack tip" },
    });
    await waitFor(() => expect(screen.queryByText("Anchor change")).toBeNull());

    mockList(linkedResponse([child, grandchild]));
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/api#127"),
    );
    const row = screen.getByRole("gridcell");
    expect(row.textContent).toContain("Stack tip");
    expect(row.getAttribute("aria-selected")).toBe("true");
  });

  test("incomplete coverage defers linked selection recovery until a complete refresh", async () => {
    mockList(linkedResponse([anchor, child]));
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(
      screen.getByRole("button", { name: /linked pull requests/ }),
    );
    fireEvent.click(screen.getByText("Child change"));

    mockList({
      ...linkedResponse([]),
      incompleteRepos: [{ repo: "Acme/API", status: "failed" }],
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );
    await screen.findByText("Partial results · 1 incomplete");
    expect(useUIStore.getState().selectedPR).toBe("acme/api#129");
    expect(useUIStore.getState().detailOpen).toBe(true);

    mockList(linkedResponse([anchor]));
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );
    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/api#130"),
    );
    expect(useUIStore.getState().detailOpen).toBe(true);
  });

  test.each(["filtered", "collapsed"])(
    "a selected child merging re-anchors to a %s peer",
    async (hiddenBy) => {
      mockList(linkedResponse([anchor, child]));
      renderMine();
      await screen.findByRole("grid");
      fireEvent.click(
        screen.getByRole("button", { name: /linked pull requests/ }),
      );
      fireEvent.click(screen.getByText("Child change"));
      expect(useUIStore.getState().selectedPR).toBe("acme/api#129");

      if (hiddenBy === "filtered") {
        fireEvent.keyDown(screen.getByRole("grid"), { key: "/" });
        fireEvent.change(screen.getByLabelText("Search pull requests"), {
          target: { value: "Child" },
        });
        await waitFor(() =>
          expect(screen.queryByText("Anchor change")).toBeNull(),
        );
      } else {
        const bucket = screen.getByText("Anchor change").closest("section")!;
        const header = within(bucket as HTMLElement).getByRole("columnheader");
        fireEvent.click(within(header).getByRole("button"));
        expect(screen.queryByText("Anchor change")).toBeNull();
      }

      mockList(linkedResponse([anchor]));
      fireEvent.click(
        screen.getByRole("button", { name: "Refresh from GitHub" }),
      );
      await waitFor(() =>
        expect(useUIStore.getState().selectedPR).toBe("acme/api#130"),
      );
    },
  );

  test.each(["dismissed", "no survivors"])(
    "linked selection handles refresh with %s",
    async (scenario) => {
      mockList(linkedResponse([anchor, child]));
      renderMine();
      await screen.findByRole("grid");
      fireEvent.click(
        screen.getByRole("button", { name: /linked pull requests/ }),
      );
      fireEvent.click(screen.getByText("Child change"));
      expect(useUIStore.getState().detailOpen).toBe(true);

      if (scenario === "dismissed") {
        act(() => useUIStore.getState().closeDetail());
      }
      mockList(linkedResponse(scenario === "dismissed" ? [anchor] : []));
      fireEvent.click(
        screen.getByRole("button", { name: "Refresh from GitHub" }),
      );
      await waitFor(() => {
        expect(useUIStore.getState().selectedPR).toBe(
          scenario === "dismissed" ? "acme/api#130" : null,
        );
        expect(useUIStore.getState().detailOpen).toBe(false);
      });
    },
  );

  test("linked drafts expand within the drafts bucket", async () => {
    mockList(
      linkedResponse([
        makePR({ ...anchor, isDraft: true }),
        makePR({ ...child, isDraft: true }),
      ]),
    );
    renderMine();
    await screen.findByRole("grid");
    const [draftAnchor] = screen.getAllByRole("gridcell");
    expect(within(draftAnchor).getByText("draft")).toBeDefined();
    expect(within(draftAnchor).getByText("2 linked")).toBeDefined();
    const bucket = draftAnchor.closest("section") as HTMLElement;
    expect(within(bucket).getByText("Your drafts")).toBeDefined();
    expect(within(bucket).getByText("2")).toBeDefined();
    fireEvent.click(
      within(draftAnchor).getByRole("button", {
        name: /linked pull requests/,
      }),
    );
    const rows = within(bucket).getAllByRole("gridcell");
    expect(rows).toHaveLength(2);
    expect(within(rows[1]).getByText("draft")).toBeDefined();
    expect(rows[1].textContent).toContain("Child change");
  });

  test("a selected anchor merging selects its standalone linked draft", async () => {
    const draft = makePR({ ...child, isDraft: true });
    mockList(linkedResponse([anchor, draft]));
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(screen.getAllByRole("gridcell")[0]);
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
    expect(screen.getAllByRole("gridcell")[1].textContent).toContain("draft");

    mockList(linkedResponse([draft]));
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/api#129"),
    );
    expect(screen.getAllByRole("gridcell")).toHaveLength(1);
  });

  test("clicking the expanded anchor while a child is selected keeps the group open", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(
      screen.getByRole("button", { name: /linked pull requests/ }),
    );
    fireEvent.click(screen.getByText("Child change"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#129");

    const anchorRow = screen.getAllByRole("gridcell")[0];
    fireEvent.click(anchorRow);

    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);
    expect(
      anchorRow.querySelector("button")?.getAttribute("aria-expanded"),
    ).toBe("true");
  });

  test("Enter on the expanded anchor while a child is selected keeps the group open", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(
      screen.getByRole("button", { name: /linked pull requests/ }),
    );
    fireEvent.click(screen.getByText("Stack tip"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#127");

    const listbox = screen.getByRole("grid");
    fireEvent.keyDown(listbox, { key: "k" });
    const anchorRow = screen.getAllByRole("gridcell")[0];
    expect(listbox.getAttribute("aria-activedescendant")).toBe(anchorRow.id);
    fireEvent.keyDown(listbox, { key: "Enter" });

    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);
    expect(
      anchorRow.querySelector("button")?.getAttribute("aria-expanded"),
    ).toBe("true");
  });

  test("a selected anchor demoted to child keeps the selection and group open", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(screen.getAllByRole("gridcell")[0]);
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);

    const newAnchor = makePR({
      ...anchor,
      number: 131,
      title: "Blocked parent",
      branch: "feature-parent",
      baseBranch: "main",
      updatedAt: "2026-06-15T13:00:00Z",
      reviewState: "changes_requested",
    });
    const demoted = makePR({ ...anchor, baseBranch: "feature-parent" });
    mockList(linkedResponse([newAnchor, demoted, child]));
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(3),
    );
    const rows = screen.getAllByRole("gridcell");
    expect(rows[0].textContent).toContain("Blocked parent");
    expect(rows[0].querySelector("button")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
    const selected = rows.find(
      (row) => row.getAttribute("aria-selected") === "true",
    );
    expect(selected?.textContent).toContain("Anchor change");
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
  });

  test("filtered selection recovery falls back to the unfiltered group anchor", async () => {
    const unrelated = makePR({
      repo: "acme/worker",
      number: 8,
      title: "Unrelated change",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    mockList(linkedResponse([anchor, child, grandchild, unrelated]));
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(
      screen.getByRole("button", { name: /linked pull requests/ }),
    );
    fireEvent.click(screen.getByText("Stack tip"));
    expect(useUIStore.getState().selectedPR).toBe("acme/api#127");

    fireEvent.keyDown(screen.getByRole("grid"), { key: "/" });
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "Unrelated" },
    });
    await waitFor(() => expect(screen.queryByText("Stack tip")).toBeNull());

    mockList(linkedResponse([anchor, child, unrelated]));
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );
    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/api#130"),
    );
  });

  test("arrow keys are inert on plain rows, expanded anchors and children", async () => {
    const other = makePR({
      repo: "acme/worker",
      number: 8,
      title: "Unrelated change",
      updatedAt: "2026-06-15T09:00:00Z",
    });
    mockList(linkedResponse([anchor, child, other]));
    renderMine();
    await screen.findByRole("grid");
    const listbox = screen.getByRole("grid");
    expect(screen.getAllByRole("gridcell")).toHaveLength(2);

    fireEvent.keyDown(listbox, { key: "ArrowLeft" });
    expect(screen.getAllByRole("gridcell")).toHaveLength(2);

    fireEvent.keyDown(listbox, { key: "j" });
    const plainID = screen.getAllByRole("gridcell")[1].id;
    expect(listbox.getAttribute("aria-activedescendant")).toBe(plainID);
    fireEvent.keyDown(listbox, { key: "ArrowRight" });
    fireEvent.keyDown(listbox, { key: "ArrowLeft" });
    expect(screen.getAllByRole("gridcell")).toHaveLength(2);
    expect(useUIStore.getState().selectedPR).toBeNull();
    expect(listbox.getAttribute("aria-activedescendant")).toBe(plainID);

    fireEvent.keyDown(listbox, { key: "k" });
    fireEvent.keyDown(listbox, { key: "ArrowRight" });
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);
    fireEvent.keyDown(listbox, { key: "ArrowRight" });
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);

    fireEvent.keyDown(listbox, { key: "j" });
    const childID = screen.getAllByRole("gridcell")[1].id;
    expect(listbox.getAttribute("aria-activedescendant")).toBe(childID);
    fireEvent.keyDown(listbox, { key: "ArrowRight" });
    fireEvent.keyDown(listbox, { key: "ArrowLeft" });
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);
    expect(useUIStore.getState().selectedPR).toBeNull();
    expect(listbox.getAttribute("aria-activedescendant")).toBe(childID);
  });

  test("a selected anchor merging moves selection to the new anchor", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    fireEvent.click(screen.getAllByRole("gridcell")[0]);
    expect(useUIStore.getState().selectedPR).toBe("acme/api#130");
    expect(screen.getAllByRole("gridcell")).toHaveLength(3);

    const newAnchor = makePR({
      ...child,
      title: "Child change",
      ...mergeable,
    });
    getPRs.mockImplementation(async () =>
      linkedResponse([newAnchor, grandchild]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from GitHub" }),
    );

    await waitFor(() =>
      expect(useUIStore.getState().selectedPR).toBe("acme/api#129"),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("gridcell")).toHaveLength(2),
    );
    const rows = screen.getAllByRole("gridcell");
    expect(rows[0].textContent).toContain("Child change");
    expect(rows[0].querySelector("button")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(rows[0].getAttribute("aria-selected")).toBe("true");
    expect(rows[1].textContent).toContain("Stack tip");
  });
});
