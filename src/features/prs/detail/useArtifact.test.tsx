import { afterAll, beforeEach, expect, jest, mock, test } from "bun:test";
import { act, waitFor } from "@testing-library/react";
import * as actualApi from "../../../lib/api";
import { LIVE_BASE_MS } from "../../../lib/liveRefresh";
import type { ArtifactResponse } from "../../../lib/types";
import { renderWithQuery } from "../../../test/render";

const getArtifact = mock(
  async (args: {
    repo: string;
    number: number;
    kind: "review" | "explain";
    refresh?: boolean;
  }): Promise<ArtifactResponse> => {
    void args;
    return {};
  },
);

mock.module("../../../lib/api", () => ({
  ...actualApi,
  getArtifact,
}));

const { useArtifact } = await import("./useArtifact");

function Probe() {
  const { artifact } = useArtifact("acme/web", 1, "review", true);
  return <div>{artifact ? "has" : "empty"}</div>;
}

beforeEach(() => {
  getArtifact.mockClear();
  getArtifact.mockImplementation(async () => ({}));
});

afterAll(() => {
  mock.module("../../../lib/api", () => actualApi);
});

test("artifact live refresh polls with refresh", async () => {
  const originalHasFocus = document.hasFocus.bind(document);
  document.hasFocus = () => true;
  jest.useFakeTimers();
  try {
    renderWithQuery(<Probe />);
    await waitFor(() => expect(getArtifact).toHaveBeenCalledTimes(1));
    expect(getArtifact).toHaveBeenLastCalledWith({
      repo: "acme/web",
      number: 1,
      kind: "review",
      refresh: false,
    });

    await act(async () => {
      jest.advanceTimersByTime(LIVE_BASE_MS);
    });
    await waitFor(() => expect(getArtifact).toHaveBeenCalledTimes(2));
    expect(getArtifact).toHaveBeenLastCalledWith({
      repo: "acme/web",
      number: 1,
      kind: "review",
      refresh: true,
    });
  } finally {
    jest.useRealTimers();
    document.hasFocus = originalHasFocus;
  }
});
