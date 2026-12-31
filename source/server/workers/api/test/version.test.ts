import { userPrincipal } from "@vipengele/ts-core-common/execution-context";
import { bearerAuthenticator } from "@vipengele/ts-core-httpserver";
import { toWorker } from "@vipengele/ts-core-httpserver/cloudflare";
import { describe, expect, test } from "vitest";
import { createServer } from "../src/server.ts";

function get(release: [string?, string?], ifNoneMatch?: string) {
  const worker = toWorker(
    createServer(
      bearerAuthenticator(async () => userPrincipal("maintainer")),
      () => true,
      ...release,
    ),
  );
  const headers = new Headers({ authorization: "Bearer token" });
  if (ifNoneMatch !== undefined) {
    headers.set("if-none-match", ifNoneMatch);
  }
  return worker.fetch(new Request("http://localhost/api/v1/version", { headers }), {}, { waitUntil: () => {} });
}

async function etagOf(...release: [string?, string?]) {
  return (await get(release)).headers.get("etag") as string;
}

describe("GET /api/v1/version", () => {
  test("answers dev for a Worker that was not released", async () => {
    const response = await get([]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: "dev", commit: "dev" });
  });

  test("answers the release it was given, under an ETag of both values", async () => {
    const response = await get(["0.1.0", "e9077b3"]);
    expect(await response.json()).toEqual({ version: "0.1.0", commit: "e9077b3" });
    const etag = response.headers.get("etag");
    expect(etag).toMatch(/^"[^"]+"$/);
    expect(await etagOf("0.1.0", "e9077b3")).toBe(etag);
    expect(await etagOf("0.1.1", "e9077b3")).not.toBe(etag);
    expect(await etagOf("0.1.0", "f000000")).not.toBe(etag);
  });

  test.each([
    ["the ETag", (etag: string) => etag],
    ["a weak form of it", (etag: string) => `W/${etag}`],
    ["a list that holds it", (etag: string) => `"other", ${etag}`],
    ["*", () => "*"],
  ])("answers 304 without a body to If-None-Match of %s", async (_name, ifNoneMatch) => {
    const etag = await etagOf();
    const response = await get([], ifNoneMatch(etag));
    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe(etag);
    expect(await response.text()).toBe("");
  });

  test("answers 200 to the ETag of another release", async () => {
    expect((await get(["0.2.0", "abc"], await etagOf("0.1.0", "abc"))).status).toBe(200);
  });
});

test("serves the allowed host and refuses another named host", async () => {
  const worker = toWorker(
    createServer(
      bearerAuthenticator(async () => userPrincipal("maintainer")),
      () => true,
      "0.1.0",
      "e9077b3",
      "api.example.com",
    ),
  );
  const status = async (host: string) =>
    (
      await worker.fetch(
        new Request(`https://${host}/api/v1/version`, { headers: { authorization: "Bearer token" } }),
        {},
        { waitUntil: () => {} },
      )
    ).status;
  expect(await status("api.example.com")).toBe(200);
  expect(await status("other.example.com")).toBe(421);
});
