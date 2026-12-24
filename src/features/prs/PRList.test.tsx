import {
  afterAll,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  test,
} from "bun:test";
import { useState } from "react";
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
import { writeSemanticDiff } from "./diff/semanticDiffFlag";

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
  writeSemanticDiff(false);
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
    expect(within(row).getByText("Merge conflicts")).toBeDefined();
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
    expect(screen.getAllByText("0 loaded")).toHaveLength(1);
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

  test("bucket headers are quiet labels and cannot collapse their rows", async () => {
    getPRs.mockImplementation(async () => listResponse([oldest]));
    await renderList();

    expect(screen.getByText("Drafts")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Drafts/ })).toBeNull();
    expect(screen.getByText(oldest.title)).toBeDefined();
  });

  test("the toolbar shows the total once and there is no list footer", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();

    expect(screen.getByText("All open")).toBeDefined();
    expect(screen.getAllByText("3")).toHaveLength(1);
    expect(screen.queryByText("j k move · enter open · f filter")).toBeNull();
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

  test("refresh keeps the semantic diff opt-in for the open pull request", async () => {
    writeSemanticDiff(true);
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
      expect(getPRDiff).toHaveBeenLastCalledWith({
        repo: "acme/web",
        number: 2,
        refresh: true,
        semantic: true,
      }),
    );
    expect(
      client.getQueryData([
        "pr-diff",
        "acme/web",
        2,
        "def9999",
        { semantic: true },
      ]),
    ).toBeDefined();
    expect(
      client.getQueryData(["pr-diff", "acme/web", 2, "def9999"]),
    ).toBeUndefined();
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

  test("repo trigger opens the picker, selects a repo and refocuses the trigger", async () => {
    getPRs.mockImplementation(async () => listResponse());
    function ScopeHarness() {
      const [repo, setRepo] = useState<string | null>(null);
      return (
        <PRList
          key={repo ?? "all"}
          tabID="all"
          tabLabel="All open"
          repo={repo}
          repos={[
            { owner: "acme", name: "web" },
            { owner: "acme", name: "api" },
          ]}
          onSelectRepo={setRepo}
        />
      );
    }
    renderWithQuery(<ScopeHarness />);
    await screen.findByRole("grid");
    const trigger = screen.getByRole("button", { name: /All repos/ });
    fireEvent.click(trigger);

    const picker = screen.getByRole("dialog", {
      name: "Choose repository",
    });
    expect(within(picker).getByLabelText("Find a repository")).toBeDefined();
    fireEvent.change(within(picker).getByLabelText("Find a repository"), {
      target: { value: "api" },
    });
    fireEvent.click(within(picker).getByRole("option", { name: "acme/api" }));

    await waitFor(() =>
      expect(getPRs).toHaveBeenLastCalledWith({
        tab: "all",
        repo: "acme/api",
        refresh: false,
      }),
    );
    const nextTrigger = await screen.findByRole("button", { name: /api/ });
    await waitFor(() => expect(document.activeElement).toBe(nextTrigger));
  });

  test("filter chips use the shared chip and Clear clears filters", async () => {
    getPRs.mockImplementation(async () => listResponse());
    await renderList();
    fireEvent.keyDown(screen.getByRole("grid"), { key: "f" });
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
    renderWithQuery(<PRList tabID="all" tabLabel="All open" repo={null} />);

    expect(
      await screen.findByText(/No pull requests in All open/),
    ).toBeDefined();
  });
});

describe("PRList linked targets", () => {
  const mergeable = {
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

  function renderMine() {
    return renderWithQuery(
      <PRList tabID="mine" tabLabel="My PRs" repo={null} />,
    );
  }

  test("fork children stay in their own buckets and label the same visible target", async () => {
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
      { bucket: "Needs a fix", number: 129, target: 127 },
      { bucket: "Your drafts", number: 131, target: 127 },
      { bucket: "Ready to merge", number: 130, target: 129 },
    ];
    for (const { bucket, number, target } of cases) {
      const rowgroup = within(grid)
        .getByText(bucket)
        .closest<HTMLElement>('[role="rowgroup"]')!;
      const numberLabel = within(rowgroup).getByText("#" + number);
      const targetLabel = within(rowgroup).getByLabelText(
        "Based on acme/api#" + target,
      );
      expect(numberLabel.nextElementSibling).toBe(targetLabel);
      expect(targetLabel.textContent).toBe("→ #" + target);
      expect(targetLabel.className).toContain("text-fg-muted");
      expect(
        targetLabel.parentElement?.lastElementChild?.getAttribute("title"),
      ).toBe("2 files changed · +12 −4");
      if (bucket === "Your drafts") {
        expect(within(rowgroup).getByTitle("Draft pull request")).toBeDefined();
      }
    }
    expect(
      within(grid)
        .getByText("#127")
        .nextElementSibling?.hasAttribute("aria-label"),
    ).toBe(false);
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
    renderMine();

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
      .getByText("#129")
      .closest<HTMLElement>('[role="gridcell"]')!;
    expect(b.getAttribute("aria-selected")).toBe("false");
    expect(within(b).getByLabelText("Based on acme/api#127")).toBeDefined();
    expect(within(grid).getByText("Needs a fix")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Needs a fix/ })).toBeNull();
  });

  test("filtering out the target removes its label", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    expect(within(grid).getByLabelText("Based on acme/api#129")).toBeDefined();

    fireEvent.keyDown(grid, { key: "/" });
    fireEvent.change(screen.getByLabelText("Search pull requests"), {
      target: { value: "Tip change" },
    });

    await waitFor(() =>
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(1),
    );
    expect(within(grid).queryByLabelText(/Based on/)).toBeNull();
  });

  test("left and right leave the cursor and selection alone", async () => {
    mockList(linkedResponse());
    renderMine();
    const grid = await screen.findByRole("grid");
    const start = grid.getAttribute("aria-activedescendant");
    fireEvent.keyDown(grid, { key: "j" });
    const next = grid.getAttribute("aria-activedescendant");
    expect(next).not.toBe(start);

    for (const key of ["ArrowRight", "ArrowLeft"]) {
      fireEvent.keyDown(grid, { key });
      expect(grid.getAttribute("aria-activedescendant")).toBe(next);
      expect(useUIStore.getState().selectedPR).toBeNull();
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(3);
    }

    fireEvent.keyDown(grid, { key: "k" });
    expect(grid.getAttribute("aria-activedescendant")).toBe(start);
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(document.getElementById(start!)?.getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  test.each(["all", "review"] as const)(
    "%s shows flat rows without targets",
    async (tabID) => {
      mockList(linkedResponse());
      renderWithQuery(<PRList tabID={tabID} tabLabel={tabID} repo={null} />);
      const grid = await screen.findByRole("grid");
      expect(within(grid).getAllByRole("gridcell")).toHaveLength(3);
      expect(within(grid).queryByLabelText(/Based on/)).toBeNull();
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

  test("rows render PR number, status icon, diff stat and inset fill", async () => {
    const failing = makePR({
      repo: "acme/api",
      number: 140,
      title: "Failing row",
      additions: 18,
      deletions: 2,
      changedFiles: 2,
      updatedAt: "2026-06-15T12:00:00Z",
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
    expect(row.className).toContain("px-3");
    expect(row.className).not.toContain("row-selected");
    expect(row.querySelector(".row-fill")).not.toBeNull();
    expect(row.querySelector(".row-selected-rail")).toBeNull();
    expect(row.querySelector(".linked-group")).toBeNull();

    const mark = within(row).getByTitle("Ready for review");
    expect(mark.className).toContain("text-accent");
    expect(mark.querySelector("svg")).not.toBeNull();

    const meta = within(row).getByText("#140").parentElement as HTMLElement;
    expect(meta.children[0].textContent).toBe("#140");
    const reason = within(meta).getByTitle("Checks failing");
    expect(reason.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    const diff = within(meta).getByTitle("2 files changed · +18 −2");
    expect(diff.textContent).toBe("+18−2");
  });

  test("selected and focused rows use flat fills, an accent rail and no accent title", async () => {
    mockList(linkedResponse());
    renderMine();
    await screen.findByRole("grid");
    const listbox = screen.getByRole("grid");
    fireEvent.keyDown(listbox, { key: "j" });
    const cursorRow = screen
      .getAllByRole("gridcell")
      .find((row) => row.id === listbox.getAttribute("aria-activedescendant"));
    expect(cursorRow?.querySelector(".row-fill")?.className).toContain(
      "bg-surface/60",
    );

    const selected = screen
      .getByText("Tip change")
      .closest<HTMLElement>('[role="gridcell"]')!;
    fireEvent.click(selected);
    expect(selected.getAttribute("aria-selected")).toBe("true");
    expect(selected.className).not.toContain("row-selected");
    expect(selected.querySelector(".row-fill")?.className).toContain(
      "bg-surface",
    );
    expect(selected.querySelector(".bg-accent")).not.toBeNull();
    const title = within(selected).getByText("Tip change");
    expect(title.className).toContain("text-fg");
    expect(title.className).not.toContain("text-accent");
    const parent = screen
      .getByText("Child change")
      .closest('[role="gridcell"]');
    fireEvent.mouseOver(selected);
    expect(
      parent?.querySelector(".row-fill")?.classList.contains("bg-surface"),
    ).toBe(false);
    expect(
      within(selected).getByLabelText("Based on acme/api#129").className,
    ).toContain("text-fg-muted");
    for (const row of screen.getAllByRole("gridcell")) {
      expect(row.className).not.toContain("before:bg-");
      expect(row.className).not.toContain("row-selected-rail");
    }
  });

  test("the initial state shows a blank reason and Unreviewed bucket header", async () => {
    const first = makePR({
      repo: "acme/api",
      number: 150,
      title: "Initial state row",
      updatedAt: "2026-06-15T12:00:00Z",
      ...mergeable,
    });
    mockList({
      prs: [first],
      viewer: { login: "viewer", name: "Viewer" },
      ownerSummaries: {
        "acme/api#150": { progress: { status: "absent" } },
      },
    });
    renderMine();
    const row = await screen.findByRole("gridcell");
    expect(screen.getByText("Unreviewed")).toBeDefined();
    expect(row.textContent).not.toContain("Needs first pass");
    const meta = within(row).getByText("#150").parentElement as HTMLElement;
    expect(meta.children[0].textContent).toBe("#150");
    expect(meta.querySelector("svg")).toBeNull();
    expect(meta.children[1].className).toContain("flex-1");
  });

  test("ready rows and drafts use the GitHub mark instead of a draft badge", async () => {
    const draft = makePR({
      repo: "acme/api",
      number: 160,
      title: "Draft row",
      isDraft: true,
      updatedAt: "2026-06-15T12:00:00Z",
    });
    const ready = makePR({
      repo: "acme/api",
      number: 161,
      title: "Ready row",
      isDraft: false,
      updatedAt: "2026-06-15T11:00:00Z",
      ...mergeable,
    });
    mockList({
      prs: [draft, ready],
      viewer: { login: "viewer", name: "Viewer" },
      ownerSummaries: {
        "acme/api#160": { progress: { status: "current" } },
        "acme/api#161": { progress: { status: "current" } },
      },
    });
    renderMine();
    const rows = await screen.findAllByRole("gridcell");
    const draftRow = rows.find((row) =>
      row.textContent?.includes("Draft row"),
    ) as HTMLElement;
    const readyRow = rows.find((row) =>
      row.textContent?.includes("Ready row"),
    ) as HTMLElement;
    expect(within(draftRow).queryByText("draft")).toBeNull();
    const draftMark = within(draftRow).getByTitle("Draft pull request");
    expect(draftMark.className).toContain("text-fg-faint");
    expect(
      draftMark.querySelector(".lucide-git-pull-request-draft"),
    ).not.toBeNull();
    const readyMark = within(readyRow).getByTitle("Ready for review");
    expect(readyMark.className).toContain("text-accent");
    expect(readyMark.querySelector(".lucide-git-pull-request")).not.toBeNull();
    const draftMeta = within(draftRow).getByText("#160")
      .parentElement as HTMLElement;
    expect(draftMeta.children[0].textContent).toBe("#160");
  });
});
