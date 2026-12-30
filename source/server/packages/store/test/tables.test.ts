// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.

import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { databases, tables, type Writer } from "../src/tables.ts";
import { databaseCalls, foreignWrites, unownedTables } from "./checks.ts";

const path = (from: string) => fileURLToPath(new URL(from, import.meta.url));

const owners: Record<string, Writer> = {
  repositories: "github-sync",
  runs: "api",
  steps: "sessions",
};

test("each writer's statements write only its own tables", async () => {
  expect(await foreignWrites(path("../src/"), tables)).toEqual([]);
});

test("a statement that writes another writer's table, or writes outside a writer, is found", async () => {
  expect(await foreignWrites(path("fixtures/writes/"), owners)).toEqual([
    "api.ts writes steps",
    "api.ts writes repositories",
    "index.ts writes runs",
    "sessions/results.ts writes runs",
    "sessions/results.ts writes ${table}",
  ]);
});

test("every table of a migration has a writer of its database", async () => {
  expect(await unownedTables(path("../migrations/"), databases, tables)).toEqual([]);
});

test("a table with no writer, or a writer of the other database, is found", async () => {
  expect(await unownedTables(path("fixtures/migrations/"), databases, owners)).toEqual([
    "github: runs",
    "factory: strays",
    "factory: orphans",
  ]);
});

test("only the store calls a database", async () => {
  expect(await databaseCalls(path("../../../"))).toEqual([]);
});

test("a database call outside the store is found", async () => {
  expect(await databaseCalls(path("fixtures/calls/"))).toEqual([
    "packages/github/src/index.ts calls exec",
    "workers/api/src/index.ts calls prepare",
    "workers/api/src/index.ts calls batch",
    "workers/api/src/index.ts calls prepare",
  ]);
});
