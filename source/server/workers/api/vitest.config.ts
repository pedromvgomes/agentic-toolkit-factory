import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { githubSyncBundle } from "./test/build-github-sync.ts";

export default defineConfig({
  test: {
    // The Worker's tests run in workerd, which has no V8 coverage.
    coverage: { provider: "istanbul" },
    projects: [
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            // The Worker behind the GITHUB_SYNC binding, built before the tests start.
            miniflare: {
              workers: [
                {
                  name: "agtk-factory-github-sync",
                  modules: true,
                  scriptPath: githubSyncBundle,
                  compatibilityDate: "2026-12-17",
                },
              ],
            },
          }),
        ],
        test: {
          name: "worker",
          include: ["test/**/*.test.ts"],
          globalSetup: "./test/build-github-sync.ts",
        },
      },
      // The scripts run on Node, with its files and processes, so their tests do too.
      { test: { name: "scripts", include: ["scripts/**/*.test.ts"] } },
    ],
  },
});
