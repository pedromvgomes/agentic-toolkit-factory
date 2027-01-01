import type { operations } from "@agtk-factory/contracts/rest-api";
import { type Authenticator, type Authorizer, HttpServer, RequestRefusedError } from "@vipengele/ts-core-httpserver";
import contract from "../../../../../contracts/rest-api/openapi.bundle.json";
import { getVersion } from "./domains/version/controller.ts";

// Every operation of the contract. `satisfies` fails the type check on an operation the contract has
// and this does not, or the reverse.
const operationStates = {
  getInbox: "unimplemented",
  openInboxSignals: "unimplemented",
  getSummary: "unimplemented",
  listExecutions: "unimplemented",
  startExecution: "unimplemented",
  getExecution: "unimplemented",
  getExecutionTranscript: "unimplemented",
  cancelExecution: "unimplemented",
  answerQuestion: "unimplemented",
  getQuestionMock: "unimplemented",
  setExecutionContinuation: "unimplemented",
  getDispatch: "unimplemented",
  pauseDispatch: "unimplemented",
  resumeDispatch: "unimplemented",
  pauseHarness: "unimplemented",
  resumeHarness: "unimplemented",
  listRepositories: "unimplemented",
  coverRepository: "unimplemented",
  uncoverRepository: "unimplemented",
  getGitHubConnection: "unimplemented",
  endGitHubConnection: "unimplemented",
  startGitHubConnection: "unimplemented",
  finishGitHubConnection: "unimplemented",
  getNotificationSettings: "unimplemented",
  setNotificationKind: "unimplemented",
  setQuietHours: "unimplemented",
  clearQuietHours: "unimplemented",
  registerDevice: "unimplemented",
  removeDevice: "unimplemented",
  listPullRequests: "unimplemented",
  getPullRequest: "unimplemented",
  listPullRequestFiles: "unimplemented",
  listPullRequestFindings: "unimplemented",
  listPullRequestHistory: "unimplemented",
  replyToFinding: "unimplemented",
  resolveFinding: "unimplemented",
  acceptFindingRisk: "unimplemented",
  markFindingFalsePositive: "unimplemented",
  resolveFixedFindings: "unimplemented",
  sendPullRequestForFixes: "unimplemented",
  clearReferral: "unimplemented",
  approvePullRequest: "unimplemented",
  closePullRequest: "unimplemented",
  holdPullRequest: "unimplemented",
  releasePullRequestHold: "unimplemented",
  mergePullRequest: "unimplemented",
  getBacklog: "unimplemented",
  getBacklogIssue: "unimplemented",
  queueBacklogIssue: "unimplemented",
  sendBackToDetailing: "unimplemented",
  openStoppedItemPullRequest: "unimplemented",
  closeStoppedItem: "unimplemented",
  listDeferredFindings: "unimplemented",
  acceptDeferredFinding: "unimplemented",
  getVersion: "handled",
} satisfies Record<keyof operations, "handled" | "unimplemented">;

/**
 * The server of the whole REST API. An unimplemented operation is a 501. A Worker that was not released has
 * the version and commit `dev`. Beside
 * `localhost` and IP literals, only `allowedHost` is served; another host is a 421.
 */
export function createServer(
  authenticator: Authenticator,
  authorizer: Authorizer,
  version = "dev",
  commit = "dev",
  allowedHost?: string,
): HttpServer {
  return HttpServer.builder()
    .documents(contract)
    .allowedHosts(...(allowedHost ? [allowedHost] : []))
    .handler("GET", "/api/v1/version", getVersion({ version, commit }))
    .catchAll(async (_ctx, { operation }) => {
      if (operationStates[operation.id as keyof operations] === "unimplemented") {
        throw new RequestRefusedError({ status: 501, code: "not_implemented", message: "not implemented" });
      }
      throw new Error(`no handler for operation ${operation.id}`);
    })
    .authenticator(authenticator)
    .authorizer(authorizer)
    .build();
}
