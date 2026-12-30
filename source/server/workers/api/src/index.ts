import { Host } from "@vipengele/ts-core-host";
import { bearerAuthenticator } from "@vipengele/ts-core-httpserver";
import { workerBuilder } from "@vipengele/ts-core-httpserver/cloudflare";
import { env } from "cloudflare:workers";
import { createServer } from "./server.ts";

const host = Host.forWorker({ defaults: {}, envPrefix: "APP" });

// The bindings that name the release.
const { APP_VERSION, APP_COMMIT } = env as { APP_VERSION?: string; APP_COMMIT?: string };

// Admits nobody: no token has a caller, and no caller may run an operation.
const server = createServer(
  bearerAuthenticator(async () => undefined),
  () => false,
  APP_VERSION,
  APP_COMMIT,
);

export default workerBuilder(server).hostedBy(host).build();
