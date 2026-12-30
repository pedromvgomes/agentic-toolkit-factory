import { Host } from "@vipengele/ts-core-host";

const host = Host.forWorker({ defaults: {}, envPrefix: "APP" });
const logger = host.logger("github-sync");

// No contract declares an operation of this Worker, so every request is refused. An HttpServer with no
// document answers its health paths with 200, so it does not serve here.
export default {
  fetch: (_request: Request, env: object) =>
    host.handle(env, () => {
      logger.info(host.executionContext(), "refused a request");
      return Response.json(
        { type: "about:blank", title: "Not Found", status: 404, code: "not_found" },
        { status: 404, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } },
      );
    }),
};
