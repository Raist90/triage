import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import * as actualHandshake from "./handshake";

mock.module("./handshake", () => ({
  getHandshake: async () => ({ port: 4321, token: "test-token" }),
}));

const { getPRDiff } = await import("./api");

afterAll(() => {
  mock.module("./handshake", () => actualHandshake);
});

const originalFetch = globalThis.fetch;

describe("getPRDiff", () => {
  const urls: string[] = [];

  beforeEach(() => {
    urls.length = 0;
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test.each([
    ["no flags", {}, "/pr/acme/web/42/diff"],
    ["refresh only", { refresh: true }, "/pr/acme/web/42/diff?refresh=1"],
    ["semantic only", { semantic: true }, "/pr/acme/web/42/diff?semantic=true"],
    [
      "both flags",
      { refresh: true, semantic: true },
      "/pr/acme/web/42/diff?refresh=1&semantic=true",
    ],
  ] as const)("serializes %s", async (_label, flags, path) => {
    await getPRDiff({ repo: "acme/web", number: 42, ...flags });

    expect(urls).toEqual([`http://127.0.0.1:4321${path}`]);
  });
});
