// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.
// The workspace's import check, run over a copy of this package beside an importing file.

import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";

const workspace = fileURLToPath(new URL("../../../", import.meta.url));
const store = fileURLToPath(new URL("../", import.meta.url));

let tree: string;

beforeEach(async () => {
  tree = await mkdtemp(join(tmpdir(), "store-imports-"));
  for (const part of ["package.json", "src"]) {
    await cp(join(store, part), join(tree, "packages/store", part), { recursive: true });
  }
});

afterEach(() => rm(tree, { recursive: true, force: true }));

async function importFrom(from: string, imported: string) {
  const file = join(tree, from);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `import "${imported}";\n`);
  const link = join(dirname(file), "node_modules/@agtk-factory/store");
  await mkdir(dirname(link), { recursive: true });
  await symlink(join(tree, "packages/store"), link);
  const run = spawnSync(
    join(workspace, "node_modules/.bin/depcruise"),
    ["--config", join(workspace, ".dependency-cruiser.json"), "."],
    { cwd: tree, encoding: "utf8" },
  );
  return { status: run.status, output: run.stdout + run.stderr };
}

test.each(["api", "github-sync", "sessions"])("%s imports its writes", async (name) => {
  const file = `workers/${name}/src/index.ts`;
  expect(await importFrom(file, `@agtk-factory/store/${name}`)).toMatchObject({ status: 0 });
});

test("a Worker imports the reads", async () => {
  expect(await importFrom("workers/api/src/index.ts", "@agtk-factory/store")).toMatchObject({
    status: 0,
  });
});

test.each([
  ["workers/api/src/index.ts", "@agtk-factory/store/sessions"],
  ["workers/sessions/src/index.ts", "@agtk-factory/store/github-sync"],
  ["workers/github-sync/src/index.ts", "../../../packages/store/src/api.ts"],
  ["packages/store/src/index.ts", "./api.ts"],
  ["packages/store/src/api.ts", "./sessions.ts"],
])("%s may not import %s", async (from, imported) => {
  const { status, output } = await importFrom(from, imported);
  expect(output).toContain("writes-only-from-their-writer");
  expect(status).not.toBe(0);
});

test("a package may not import a writer's writes", async () => {
  const { status, output } = await importFrom(
    "packages/github/src/index.ts",
    "@agtk-factory/store/api",
  );
  expect(output).toContain("no-package-imports-writes");
  expect(status).not.toBe(0);
});
