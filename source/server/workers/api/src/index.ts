import { Host } from "@vipengele/ts-core-host";
import { workerBuilder } from "@vipengele/ts-core-httpserver/cloudflare";
import { env } from "cloudflare:workers";
import { type AuthSettings, googleSignIn } from "./auth.ts";
import { createServer } from "./server.ts";

// Read from APP_GOOGLE_CLIENT_IDS, separated by commas, and APP_ALLOWED_EMAIL.
const defaults: AuthSettings = { googleClientIds: [], allowedEmail: "" };
const host = Host.forWorker({ defaults, envPrefix: "APP" });

// The bindings that name the release.
const { APP_VERSION, APP_COMMIT } = env as { APP_VERSION?: string; APP_COMMIT?: string };

const { authenticator, authorizer } = googleSignIn(host);
const server = createServer(authenticator, authorizer, APP_VERSION, APP_COMMIT);

export default workerBuilder(server).hostedBy(host).build();
