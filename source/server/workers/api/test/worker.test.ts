import { userPrincipal } from "@vipengele/ts-core-common/execution-context";
import { bearerAuthenticator } from "@vipengele/ts-core-httpserver";
import { toWorker, type Worker } from "@vipengele/ts-core-httpserver/cloudflare";
import { describe, expect, test } from "vitest";
import deployed from "../src/index.ts";
import { createServer } from "../src/server.ts";

const admitting = toWorker(
  createServer(
    bearerAuthenticator(async () => userPrincipal("maintainer")),
    () => true,
  ),
);

async function answer(worker: Worker, method: string, path: string) {
  const request = new Request(`http://localhost${path}`, { method, headers: { authorization: "Bearer token" } });
  const response = await worker.fetch(request, {}, { waitUntil: () => {} });
  const { code } = (await response.json()) as { code: string };
  return { status: response.status, code };
}

const version = "/api/v1/version";
const undeclared = `${version}?undeclared=1`;
const overLong = `/api/v1/executions?issue=${"a".repeat(201)}`;

describe("the deployed Worker without settings", () => {
  test.each([
    ["GET", "/api/v1/version"],
    ["GET", "/api/v1/nothing"],
    ["POST", "/api/v1/version"],
    ["GET", undeclared],
    ["GET", overLong],
  ])("answers 401 to %s %s", async (method, path) => {
    expect(await answer(deployed, method, path)).toEqual({ status: 401, code: "unauthorized" });
  });

  test("leaves the GitHub callback open, which is not implemented", async () => {
    expect(await answer(deployed, "GET", "/api/v1/github/callback?state=s")).toEqual({
      status: 501,
      code: "not_implemented",
    });
  });

  test.each(["/livez", "/readyz"])("answers GET %s without a token with only ok", async (path) => {
    const request = new Request(`http://localhost${path}`);
    const response = await deployed.fetch(request, {}, { waitUntil: () => {} });
    expect({ status: response.status, body: await response.text() }).toEqual({ status: 200, body: "ok\n" });
  });
});

describe("a Worker that admits the caller", () => {
  test.each([
    ["GET", "/api/v1/nothing", 404, "not_found"],
    ["POST", "/api/v1/version", 405, "method_not_allowed"],
    ["GET", undeclared, 400, "bad_request"],
    ["GET", overLong, 400, "bad_request"],
    ["GET", "/api/v1/inbox", 501, "not_implemented"],
  ])("answers %s %s with %i %s", async (method, path, status, code) => {
    expect(await answer(admitting, method, path)).toEqual({ status, code });
  });
});
