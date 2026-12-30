import { expect, test } from "vitest";

test("the package loads by its name", async () => {
  await expect(import("@agtk-factory/github")).resolves.toBeDefined();
});
