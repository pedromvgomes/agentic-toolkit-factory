// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.
// biome-ignore-all lint/correctness/noProcessGlobal: this file runs on Node, never in a Worker.
// Writes src/session-tools.ts. With --check it writes nothing and fails when the file differs.

import { readFile, writeFile } from "node:fs/promises";
import { output, sessionToolsTypes } from "./session-tools-types.ts";

const types = await sessionToolsTypes();
if (!process.argv.includes("--check")) {
  await writeFile(output, types);
} else if ((await readFile(output, "utf8")) !== types) {
  console.error("src/session-tools.ts differs from the schemas; run `gmake generate-contracts`");
  process.exitCode = 1;
}
