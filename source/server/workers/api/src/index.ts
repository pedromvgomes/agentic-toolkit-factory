import { Host } from "@vipengele/ts-core-host";
import { bearerAuthenticator } from "@vipengele/ts-core-httpserver";
import { workerBuilder } from "@vipengele/ts-core-httpserver/cloudflare";
import { createServer } from "./server.ts";

const host = Host.forWorker({ defaults: {}, envPrefix: "APP" });

// Admits nobody: no token has a caller, and no caller may run an operation.
const server = createServer(
  bearerAuthenticator(async () => undefined),
  () => false,
);

export default workerBuilder(server).hostedBy(host).build();
