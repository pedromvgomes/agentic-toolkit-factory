import { type Authenticator, type Authorizer, HttpServer, RequestRefusedError } from "@vipengele/ts-core-httpserver";
import contract from "../../../../../contracts/rest-api/openapi.bundle.json";

/** The server of the whole REST API. An operation with no handler of its own is a 501. */
export function createServer(authenticator: Authenticator, authorizer: Authorizer): HttpServer {
  return HttpServer.builder()
    .documents(contract)
    .catchAll(async () => {
      throw new RequestRefusedError({ status: 501, code: "not_implemented", message: "not implemented" });
    })
    .authenticator(authenticator)
    .authorizer(authorizer)
    .build();
}
