// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.

import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { output, sessionToolsTypes } from "../scripts/session-tools-types.ts";

test("the committed types are those of the session tools' schemas", async () => {
  expect(await readFile(output, "utf8")).toBe(await sessionToolsTypes());
});
