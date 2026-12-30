import { exports } from "cloudflare:workers";
import { describe, expect, test } from "vitest";

describe("the deployed Worker", () => {
  test.each([
    ["GET", "/"],
    ["GET", "/livez"],
    ["GET", "/readyz"],
    ["POST", "/api/v1/version"],
  ])("refuses %s %s with a 404 problem", async (method, path) => {
    const response = await exports.default.fetch(`http://localhost${path}`, { method });
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(await response.json()).toMatchObject({ status: 404, code: "not_found" });
  });
});
