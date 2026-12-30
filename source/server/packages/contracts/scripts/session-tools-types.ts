// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.
// The TypeScript types of the session tools' schemas, as the text of src/session-tools.ts. A type
// holds less than its schema: an `if`/`then` rule and a bound on a number or a string are checked
// only by validating against the schema.

import { readFile } from "node:fs/promises";
import { compile } from "json-schema-to-typescript";

const schemas = new URL("../../../../../contracts/session-tools/", import.meta.url);

export const output = new URL("../src/session-tools.ts", import.meta.url);

export async function sessionToolsTypes(): Promise<string> {
  const types = await Promise.all(
    [
      ["Ask", "ask.schema.json"],
      ["Finish", "finish.schema.json"],
    ].map(async ([name, file]) => {
      const schema = JSON.parse(await readFile(new URL(file, schemas), "utf8"));
      // `format: false` leaves out Prettier, so the text depends on this package's versions alone.
      return compile(schema, name, { bannerComment: "", format: false });
    }),
  );
  return [
    "// Generated from contracts/session-tools by `gmake generate-contracts`. Do not edit.\n",
    ...types,
  ].join("\n");
}
