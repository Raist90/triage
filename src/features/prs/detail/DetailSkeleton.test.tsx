import { beforeEach, describe, expect, test } from "bun:test";
import { QueryObserver } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import type { PRListResponse } from "../../../lib/types";
import { useUIStore } from "../../../stores/ui";
import { makePR } from "../../../test/fixtures";
import { createTestQueryClient, renderWithQuery } from "../../../test/render";
import { prListQueryKey } from "../prListState";
import { DetailSkeleton } from "./DetailSkeleton";

const pr = makePR({ repo: "acme/web", number: 42, title: "Shared prefix PR" });

beforeEach(() => {
  useUIStore.setState({ activeTabID: null });
});

describe("DetailSkeleton", () => {
  test("finds the known PR through the active list prefix without an active tab", () => {
    const client = createTestQueryClient();
    const response: PRListResponse = {
      prs: [pr],
      viewer: { login: "viewer", name: "Viewer" },
    };
    client.setQueryData(prListQueryKey("all"), response);
    const observer = new QueryObserver(client, {
      queryKey: prListQueryKey("all"),
      queryFn: async () => response,
      enabled: true,
      staleTime: Infinity,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      renderWithQuery(
        <DetailSkeleton
          repo={pr.repo}
          number={pr.number}
          visible
          barOpen={false}
        />,
        { client },
      );
      expect(screen.getByText(pr.title)).toBeDefined();
    } finally {
      unsubscribe();
      observer.destroy();
    }
  });
});
