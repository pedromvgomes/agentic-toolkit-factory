// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.
// The rules of the databases that the import check cannot see, read off the source text.

import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { databases, Writer } from "../src/tables.ts";

type Owners = Record<string, Writer>;

async function sources(root: string): Promise<[path: string, text: string][]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const paths = entries
    .filter((entry) => entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .filter((path) => !/(^|\/)(node_modules|dist|test|\.wrangler)\//.test(path));
  return Promise.all(
    paths.sort().map(async (path) => [path, await readFile(join(root, path), "utf8")]),
  );
}

const tableName = (written: string) => written.replace(/["'`[\]]/g, "").toLowerCase();

// Limit: it reads text, so a statement assembled from pieces that split its verb from its table passes.
const write =
  /\b(?:insert\s+(?:or\s+\w+\s+)?into|replace\s+into|delete\s+from|update\s+(?:or\s+\w+\s+)?(?=\S+(?:\s+as\s+\w+)?\s+set\b))\s*([^\s(;,)]+)/gi;

/** The writes in a store's src/ of a table by code that is not its writer's. */
export async function foreignWrites(src: string, owners: Owners): Promise<string[]> {
  return (await sources(src)).flatMap(([path, text]) => {
    const writer = path.split(/[./]/)[0];
    return [...text.matchAll(write)]
      .map((match) => tableName(match[1] ?? ""))
      .filter((table) => owners[table] !== writer)
      .map((table) => `${path} writes ${table}`);
  });
}

const schemaChange =
  /\b(?:(create)\s+(?:virtual\s+)?table\s+(?:if\s+not\s+exists\s+)?|(drop)\s+table\s+(?:if\s+exists\s+)?|alter\s+table\s+([^\s;]+)\s+rename\s+to\s+)([^\s(;]+)/gi;

/** The tables the migrations leave in a database that no writer of that database owns. */
export async function unownedTables(
  migrations: string,
  writers: typeof databases,
  owners: Owners,
): Promise<string[]> {
  const unowned: string[] = [];
  for (const [database, allowed] of Object.entries(writers)) {
    const folder = join(migrations, database);
    const found = new Set<string>();
    for (const file of (await readdir(folder)).filter((name) => name.endsWith(".sql")).sort()) {
      const sql = (await readFile(join(folder, file), "utf8")).replace(/--.*|\/\*[\s\S]*?\*\//g, "");
      for (const [, create, drop, renamed, name = ""] of sql.matchAll(schemaChange)) {
        if (create) found.add(tableName(name));
        else if (drop) found.delete(tableName(name));
        else {
          found.delete(tableName(renamed ?? ""));
          found.add(tableName(name));
        }
      }
    }
    for (const table of found) {
      const owner = owners[table];
      if (!owner || !allowed.includes(owner)) unowned.push(`${database}: ${table}`);
    }
  }
  return unowned;
}

// Limit: any method of these names is refused, RegExp's exec among them (use String's match), and a
// method taken off the database by destructuring passes.
const databaseCall = /\.\s*(prepare|batch|exec)\s*(?:<[^()]*>\s*)?\(|\[\s*["'`](prepare|batch|exec)["'`]\s*\]/g;

/** The calls of a database's statement methods outside packages/store, in a workspace. */
export async function databaseCalls(workspace: string): Promise<string[]> {
  return (await sources(workspace))
    .filter(([path]) => /^(workers|packages)\//.test(path) && !path.startsWith("packages/store/"))
    .flatMap(([path, text]) =>
      [...text.matchAll(databaseCall)].map((match) => `${path} calls ${match[1] ?? match[2]}`),
    );
}
