import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { githubSyncBundle } from "./test/build-github-sync.ts";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // The Worker behind the GITHUB_SYNC binding, built before the tests start.
      miniflare: {
        workers: [
          {
            name: "agtk-factory-github-sync",
            modules: true,
            scriptPath: fileURLToPath(githubSyncBundle),
            compatibilityDate: "2026-12-17",
          },
        ],
      },
    }),
  ],
  test: {
    globalSetup: "./test/build-github-sync.ts",
    // The tests run in workerd, which has no V8 coverage.
    coverage: { provider: "istanbul" },
  },
});
