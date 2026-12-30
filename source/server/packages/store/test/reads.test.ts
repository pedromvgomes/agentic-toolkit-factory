import { expect, test } from "vitest";
import { tableNames } from "../src/index.ts";

test("the table names are those of the rows the database answers", async () => {
  const database = {
    prepare: () => ({ all: async <Row>() => ({ results: [{ name: "runs" }, { name: "steps" }] as Row[] }) }),
  };

  expect(await tableNames(database)).toEqual(["runs", "steps"]);
});
