import { env } from "cloudflare:workers";
import { expect, test } from "vitest";

test("api reaches github-sync over its service binding", async () => {
  const response = await env.GITHUB_SYNC.fetch("http://github-sync/anything");

  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ code: "not_found" });
});
