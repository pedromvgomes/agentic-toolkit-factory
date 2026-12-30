// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.
// The workspace's import check refuses each import that crosses a layer, a domain or a Worker. Each
// case lays one file over a copy of the fixture tree, which passes on its own.

import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";

const workspace = fileURLToPath(new URL("../../../", import.meta.url));
const fixtures = fileURLToPath(new URL("fixtures/imports/", import.meta.url));

let tree: string;

beforeEach(async () => {
  tree = await mkdtemp(join(tmpdir(), "import-check-"));
  await cp(fixtures, tree, { recursive: true });
});

afterEach(() => rm(tree, { recursive: true, force: true }));

function check() {
  const run = spawnSync(
    join(workspace, "node_modules/.bin/depcruise"),
    ["--config", join(workspace, ".dependency-cruiser.json"), "."],
    { cwd: tree, encoding: "utf8" },
  );
  return { status: run.status, output: run.stdout + run.stderr };
}

test("imports that follow the layers pass", () => {
  expect(check()).toMatchObject({ status: 0 });
});

const api = "workers/api/src";

test.each([
  ["controller-calls-services-only", "domains/merge/controller.ts", "./repository.ts"],
  ["controller-calls-services-only", "domains/merge/controller.ts", "./gateway.ts"],
  [
    "controller-calls-services-only",
    "domains/merge/controller.ts",
    "../../../../../packages/store/src/index.ts",
  ],
  ["nothing-below-imports-a-controller", "domains/merge/service.ts", "./controller.ts"],
  ["repositories-and-gateways-import-no-service", "domains/merge/repository.ts", "./service.ts"],
  ["repository-imports-no-gateway", "domains/merge/repository.ts", "./gateway.ts"],
  ["gateway-imports-no-repository", "domains/merge/gateway.ts", "./repository.ts"],
  ["another-domain-only-through-its-service", "domains/merge/service.ts", "../backlog/repository.ts"],
  ["domain-helpers-import-no-layer", "domains/merge/helper.ts", "./repository.ts"],
  ["only-the-entry-wires-repositories-and-gateways", "router.ts", "./domains/merge/repository.ts"],
  ["no-worker-imports-another-worker", "index.ts", "../../sessions/src/index.ts"],
  ["every-import-resolves", "index.ts", "./missing.ts"],
])("%s: %s may not import %s", async (rule, file, imported) => {
  await writeFile(join(tree, api, file), `import type {} from "${imported}";\n`);
  const { status, output } = check();
  expect(output).toContain(rule);
  expect(status).not.toBe(0);
});

test("a package may not import a Worker", async () => {
  const file = join(tree, "packages/store/src/index.ts");
  await writeFile(file, 'import "../../../workers/sessions/src/index.ts";\n');
  expect(check().output).toContain("no-package-imports-a-worker");
});

test("a package's src/index.ts may not wire a repository", async () => {
  const src = join(tree, "packages/store/src");
  await mkdir(join(src, "domains/issues"), { recursive: true });
  await writeFile(join(src, "domains/issues/repository.ts"), "export {};\n");
  await writeFile(join(src, "index.ts"), 'export * from "./domains/issues/repository.ts";\n');
  expect(check().output).toContain("only-the-entry-wires-repositories-and-gateways");
});

test("a Worker imported by its package name is refused", async () => {
  const sessions = join(tree, "workers/sessions");
  await writeFile(
    join(sessions, "package.json"),
    '{ "name": "sessions", "exports": "./src/index.ts" }\n',
  );
  const link = join(tree, "workers/api/node_modules/sessions");
  await mkdir(dirname(link), { recursive: true });
  await symlink(sessions, link);
  await writeFile(join(tree, api, "index.ts"), 'import "sessions";\n');
  expect(check().output).toContain("no-worker-imports-another-worker");
});
