import { createGoogleIdTokenVerifier, type GoogleIdTokenVerifier } from "@vipengele/ts-core-auth/google";
import type { WorkerHost } from "@vipengele/ts-core-host";
import { type Authenticator, type Authorizer, bearerAuthenticator } from "@vipengele/ts-core-httpserver";

type Principal = Parameters<Authorizer>[1];

/** The settings of the sign-in. One that is empty refuses everybody. */
export type AuthSettings = {
  /** The OAuth client IDs a token may be issued for. */
  readonly googleClientIds: readonly string[];
  /** The one Google account that is let in. */
  readonly allowedEmail: string;
};

/** Lets in the one allowed Google account: another account is a 403, and anything else a 401. */
export function googleSignIn(host: Pick<WorkerHost<AuthSettings>, "configuration" | "logger">): {
  authenticator: Authenticator;
  authorizer: Authorizer;
} {
  const logger = host.logger("api.auth");
  // The principals of fully verified tokens, by identity: no ID or other field of a principal lets it in.
  const admitted = new WeakSet<Principal>();
  let verifier: GoogleIdTokenVerifier | undefined;

  // The settings are readable only once a request is being answered. The verifier holds the cache of
  // Google's keys, so it is kept.
  const keptVerifier = () => {
    const { googleClientIds, allowedEmail } = host.configuration();
    verifier ??= createGoogleIdTokenVerifier({ audiences: googleClientIds, allowedEmails: [allowedEmail] });
    return verifier;
  };

  return {
    // Empty settings make `keptVerifier` throw, which the server answers 401 as it does any throw here.
    authenticator: bearerAuthenticator(async (ctx, token) => {
      const result = await keptVerifier().verify(token);
      if (result.ok) {
        const principal: Principal = { kind: "user", id: "allowed-account" };
        admitted.add(principal);
        return principal;
      }
      logger.info(ctx, "refused a Google token", { reason: result.reason });
      // The email is the verifier's last check, so this token is a valid one of another account.
      return result.reason === "email-not-allowed" ? { kind: "user", id: "another-account" } : undefined;
    }),
    authorizer: (_ctx, principal) => admitted.has(principal),
  };
}
