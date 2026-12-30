// biome-ignore-all lint/correctness/noNodejsModules: this file runs on Node, never in a Worker.
// biome-ignore-all lint/correctness/noProcessGlobal: this file runs on Node, never in a Worker.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";

const script = fileURLToPath(new URL("google-id-token.ts", import.meta.url));
const clientSecret = "the-client-secret";

let folder: string;
let clientFile: string;
let refreshTokenFile: string;
let google: Server;
/** What the script sent to Google's token endpoint, in order. */
let requests: Record<string, string>[];
/** What Google's token endpoint answers, in order. */
let answers: object[];

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "google-id-token-"));
  refreshTokenFile = join(folder, "config", "agtk-factory", "google-refresh-token");
  requests = [];
  answers = [];
  google = createServer(async (request, response) => {
    requests.push(Object.fromEntries(new URLSearchParams(await text(request))));
    const answer = answers.shift() ?? { error: "unexpected_request" };
    response.writeHead("error" in answer ? 400 : 200).end(JSON.stringify(answer));
  }).listen(0, "127.0.0.1");
  await once(google, "listening");
  const origin = `http://127.0.0.1:${(google.address() as AddressInfo).port}`;
  clientFile = join(folder, "client.json");
  const installed = {
    client_id: "client.example",
    client_secret: clientSecret,
    auth_uri: `${origin}/auth`,
    token_uri: `${origin}/token`,
  };
  writeFileSync(clientFile, JSON.stringify({ installed }));
});

afterEach(() => {
  google.close();
  rmSync(folder, { recursive: true });
});

function keep(refreshToken: string, mode: number) {
  mkdirSync(dirname(refreshTokenFile), { recursive: true });
  writeFileSync(refreshTokenFile, refreshToken, { mode });
}

/** Runs the script, and calls `browser` with the address it asks the person to sign in at. */
async function run(browser: (address: URL) => Promise<unknown> = () => Promise.reject(new Error("asked to sign in"))) {
  // An empty PATH holds no browser to open, and the umask takes no permission from a file the script creates.
  const child = spawn("/bin/sh", ["-c", 'umask 0; exec "$0" "$@"', process.execPath, script, clientFile], {
    env: { PATH: "", XDG_CONFIG_HOME: join(folder, "config") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const ended = once(child, "close");
  const stdout = text(child.stdout);
  let stderr = "";
  let visited: Promise<unknown> | undefined;
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
    const address = stderr.match(/^(http\S+)\n/m)?.[1];
    if (address !== undefined && visited === undefined) {
      visited = browser(new URL(address));
      visited.catch(() => child.kill());
    }
  });
  const [code] = await ended;
  await visited;
  return { code, stdout: await stdout, stderr };
}

/** Follows the redirect back to the script, as the browser does after the person's answer to Google. */
function redirect(address: URL, parameters: Record<string, string>) {
  return fetch(`${address.searchParams.get("redirect_uri")}/?${new URLSearchParams(parameters)}`);
}

function signIn(address: URL) {
  return redirect(address, { state: address.searchParams.get("state") ?? "", code: "the-code" });
}

test("the first run signs in, keeps the refresh token for its owner alone and prints only the ID token", async () => {
  answers = [{ id_token: "first-id-token", refresh_token: "the-refresh-token" }];
  let address = new URL("http://unset");
  const { code, stdout, stderr } = await run((asked) => {
    address = asked;
    return signIn(asked);
  });

  expect({ code, stdout }).toEqual({ code: 0, stdout: "first-id-token\n" });
  expect(stderr).not.toContain("the-refresh-token");
  expect(stderr).not.toContain(clientSecret);

  const asked = Object.fromEntries(address.searchParams);
  expect(asked).toMatchObject({
    client_id: "client.example",
    response_type: "code",
    scope: "openid email",
    access_type: "offline",
    code_challenge_method: "S256",
  });
  expect(asked.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(requests).toEqual([
    {
      grant_type: "authorization_code",
      client_id: "client.example",
      client_secret: clientSecret,
      code: "the-code",
      redirect_uri: asked.redirect_uri,
      code_verifier: expect.stringMatching(/^[\w-]{43}$/),
    },
  ]);
  const challenge = createHash("sha256").update(requests[0]?.code_verifier ?? "").digest("base64url");
  expect(asked.code_challenge).toBe(challenge);

  expect(readFileSync(refreshTokenFile, "utf8")).toBe("the-refresh-token");
  expect(statSync(refreshTokenFile).mode & 0o777).toBe(0o600);
});

test("a later run prints a fresh ID token without a sign-in", async () => {
  keep("the-refresh-token", 0o600);
  answers = [{ id_token: "fresh-id-token" }];

  expect(await run()).toMatchObject({ code: 0, stdout: "fresh-id-token\n", stderr: "" });
  expect(requests).toEqual([
    {
      grant_type: "refresh_token",
      client_id: "client.example",
      client_secret: clientSecret,
      refresh_token: "the-refresh-token",
    },
  ]);
});

test.each(["invalid_grant", "unauthorized_client"])("signs in again when Google answers %s", async (error) => {
  keep("a-refused-refresh-token", 0o600);
  answers = [{ error }, { id_token: "new-id-token", refresh_token: "a-new-refresh-token" }];

  const { code, stdout, stderr } = await run(signIn);
  expect({ code, stdout }).toEqual({ code: 0, stdout: "new-id-token\n" });
  expect(stderr).not.toContain("refresh-token");
  expect(readFileSync(refreshTokenFile, "utf8")).toBe("a-new-refresh-token");
});

test("fails without a sign-in when Google refuses the client", async () => {
  keep("the-refresh-token", 0o600);
  answers = [{ error: "invalid_client", error_description: "The client was not found." }];

  const { code, stdout, stderr } = await run();
  expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
  expect(stderr).toContain("invalid_client: The client was not found.");
  expect(stderr).not.toContain("the-refresh-token");
  expect(stderr).not.toContain(clientSecret);
});

test.each(["640", "604", "620"])("refuses a refresh token file of mode %s", async (mode) => {
  keep("the-refresh-token", 0o600);
  // The umask of the tests would take permissions from the mode a file is created with.
  chmodSync(refreshTokenFile, Number.parseInt(mode, 8));

  const { code, stdout, stderr } = await run();
  expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
  expect(stderr).toContain(`others can read or write ${refreshTokenFile}`);
  expect(stderr).not.toContain("the-refresh-token");
  expect(requests).toEqual([]);
});

test.each([
  ["the wrong state", { state: "wrong", code: "a-stray-code" }],
  ["no state", { code: "a-stray-code" }],
])("refuses a redirect with %s and keeps waiting for its own", async (_name, parameters) => {
  answers = [{ id_token: "first-id-token", refresh_token: "the-refresh-token" }];
  const statuses: number[] = [];
  const { code, stdout } = await run(async (address) => {
    statuses.push((await redirect(address, parameters)).status);
    statuses.push((await fetch(`${address.searchParams.get("redirect_uri")}//`)).status);
    statuses.push((await signIn(address)).status);
  });
  expect({ code, stdout, statuses }).toEqual({ code: 0, stdout: "first-id-token\n", statuses: [400, 400, 200] });
  expect(requests.map((request) => request.code)).toEqual(["the-code"]);
});

test("fails when the person refuses the sign-in", async () => {
  const { code, stdout, stderr } = await run((address) =>
    redirect(address, { state: address.searchParams.get("state") ?? "", error: "access_denied" }),
  );
  expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
  expect(stderr).toContain("access_denied");
});

test("a client file that does not parse is refused without a word of it", async () => {
  writeFileSync(clientFile, `{"installed":{"client_secret":"${clientSecret}"x}}`);

  const { code, stderr } = await run();
  expect(code).toBe(1);
  expect(stderr).toContain("is not the JSON of a Google OAuth client");
  expect(stderr).not.toContain("secret");
});
