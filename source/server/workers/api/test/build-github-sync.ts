// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.

import { execFileSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";

const worker = new URL("../../github-sync/", import.meta.url);
const out = new URL("../.wrangler/github-sync/", import.meta.url);

export const githubSyncBundle = fileURLToPath(new URL("index.js", out));

export default function build() {
  execFileSync(
    fileURLToPath(new URL("node_modules/.bin/wrangler", worker)),
    ["deploy", "--dry-run", "--outdir", fileURLToPath(out)],
    { cwd: worker, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: "pipe" },
  );
}
