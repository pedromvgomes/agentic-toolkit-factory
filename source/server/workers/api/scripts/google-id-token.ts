// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.
// biome-ignore-all lint/correctness/noProcessGlobal: this file runs on Node, never in a Worker.
// Prints a fresh Google ID token, and nothing else, on standard output. Without a refresh token that
// Google accepts, it signs in through the browser first and keeps the refresh token for the next run.

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

interface Client {
  readonly client_id: string;
  readonly client_secret: string;
  readonly auth_uri: string;
  readonly token_uri: string;
}

interface Tokens {
  readonly id_token: string;
  /** Only the answer to a sign-in carries it. */
  readonly refresh_token: string;
  readonly error?: undefined;
}

interface Refusal {
  readonly error: string;
  readonly error_description?: string;
}

const clientFile = process.argv[2];
if (clientFile === undefined) {
  console.error("usage: node google-id-token.ts <the Desktop client's downloaded JSON>");
  process.exit(2);
}
const client = parseClient(readFileSync(clientFile, "utf8"));
const refreshTokenFile = join(
  process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
  "agtk-factory",
  "google-refresh-token",
);

const refreshToken = readRefreshToken();
const idToken = (refreshToken && (await refresh(refreshToken))) || (await signIn());
console.log(idToken);

function parseClient(json: string): Client {
  let installed: Client | undefined;
  try {
    installed = JSON.parse(json).installed;
  } catch {
    // The parser's message quotes the file, which holds the client secret.
  }
  if (!installed) {
    throw new Error(`${clientFile} is not the JSON of a Google OAuth client of the type Desktop app`);
  }
  return installed;
}

function readRefreshToken(): string | undefined {
  if (!existsSync(refreshTokenFile)) {
    return undefined;
  }
  if (statSync(refreshTokenFile).mode & 0o077) {
    throw new Error(`others can read or write ${refreshTokenFile}: delete it, and run this again to sign in`);
  }
  return readFileSync(refreshTokenFile, "utf8");
}

/** Answers undefined when Google refuses the refresh token. */
async function refresh(token: string): Promise<string | undefined> {
  const answer = await requestTokens({ grant_type: "refresh_token", refresh_token: token });
  // Google answers unauthorized_client to a refresh token that another client was given.
  if (answer.error === "invalid_grant" || answer.error === "unauthorized_client") {
    return undefined;
  }
  return granted(answer).id_token;
}

async function signIn(): Promise<string> {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");

  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const url = new URL(client.auth_uri);
  url.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    // Google gives a refresh token for offline access, and a new one only with consent.
    access_type: "offline",
    prompt: "consent",
  }).toString();

  const redirect = new Promise<URLSearchParams>((resolve) => {
    server.on("request", (request, response) => {
      const address = URL.parse(request.url ?? "/", redirectUri);
      // A request target such as // is no address, and a throw here ends the process.
      if (address === null) {
        response.writeHead(400).end();
        return;
      }
      // A browser also asks for /favicon.ico.
      if (address.pathname !== "/") {
        response.writeHead(404).end();
        return;
      }
      // Any local program or web page can reach this port, so only a redirect with this sign-in's state ends the wait.
      const answersSignIn = address.searchParams.get("state") === state;
      const refused = !answersSignIn || !address.searchParams.has("code");
      // The response closes whether its reply is written or the browser drops the connection first.
      if (answersSignIn) {
        response.once("close", () => resolve(address.searchParams));
      }
      response
        .writeHead(refused ? 400 : 200, { "content-type": "text/plain" })
        .end(refused ? "The sign-in was refused." : "Return to the terminal.");
    });
  });

  console.error(`Sign in with Google in the browser, at\n${url}`);
  // Without a browser to open, the person follows the printed address.
  spawn(process.platform === "darwin" ? "open" : "xdg-open", [url.href], { detached: true, stdio: "ignore" })
    .on("error", () => {})
    .unref();

  const answer = await redirect;
  server.close();
  server.closeAllConnections();
  const code = answer.get("code");
  if (code === null) {
    throw new Error(`Google refused the sign-in: ${answer.get("error")}`);
  }

  const tokens = granted(
    await requestTokens({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirectUri }),
  );
  mkdirSync(dirname(refreshTokenFile), { recursive: true, mode: 0o700 });
  writeFileSync(refreshTokenFile, tokens.refresh_token, { mode: 0o600 });
  return tokens.id_token;
}

async function requestTokens(grant: Record<string, string>): Promise<Tokens | Refusal> {
  const response = await fetch(client.token_uri, {
    method: "POST",
    body: new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, ...grant }),
  });
  return (await response.json()) as Tokens | Refusal;
}

function granted(answer: Tokens | Refusal): Tokens {
  if (answer.error !== undefined) {
    throw new Error(`Google gave no token: ${answer.error}: ${answer.error_description}`);
  }
  return answer;
}
