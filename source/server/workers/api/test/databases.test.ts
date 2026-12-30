import { tableNames } from "@agtk-factory/store";
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";

test("the Worker reads each database through the store", async () => {
  await env.GITHUB_DB.exec("CREATE TABLE only_in_github (id INTEGER)");
  await env.FACTORY_DB.exec("CREATE TABLE only_in_factory (id INTEGER)");

  const github = await tableNames(env.GITHUB_DB);
  const factory = await tableNames(env.FACTORY_DB);

  expect(github).toContain("only_in_github");
  expect(github).not.toContain("only_in_factory");
  expect(factory).toContain("only_in_factory");
  expect(factory).not.toContain("only_in_github");
});
