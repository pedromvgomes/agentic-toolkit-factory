import type { Worker } from "@vipengele/ts-core-httpserver/cloudflare";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  byAnotherKey,
  byPublicKeyAsSecret,
  googleKeys,
  newInstance,
  replaceNetwork,
  seconds,
  send,
  settings,
  token,
  unsigned,
} from "./google.ts";

const unauthorized = {
  status: 401,
  body: {
    type: "about:blank",
    title: "Unauthorized",
    status: 401,
    detail: "authentication required",
    code: "unauthorized",
  },
};
const served = { status: 200 };

let worker: Worker;
let network: ReturnType<typeof replaceNetwork>;
let logged: string;

beforeEach(async () => {
  logged = "";
  for (const method of ["debug", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...line) => {
      logged += `${line.join(" ")}\n`;
    });
  }
  network = replaceNetwork(googleKeys);
  worker = await newInstance();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a configured Worker", () => {
  test("serves the allowed account, and fetches Google's keys once", async () => {
    expect(await send(worker, settings, await token())).toMatchObject(served);
    expect(await send(worker, settings, await token({ aud: "other-client.example" }))).toMatchObject(served);
    expect(network).toHaveBeenCalledTimes(1);
  });

  test("logs no identifier of the allowed account", async () => {
    expect(await send(worker, settings, await token())).toMatchObject(served);
    expect(logged).toContain("allowed-account");
    expect(logged).not.toContain("1234567890");
  });

  test("answers 403 to another account, also after it served the allowed one", async () => {
    expect(await send(worker, settings, await token())).toMatchObject(served);
    const other = await token({ email: "somebody@example.com" });
    expect(await send(worker, settings, other)).toMatchObject({ status: 403, body: { code: "forbidden" } });
    expect(logged).toContain('"reason":"email-not-allowed"');
    expect(logged).not.toContain(other);
    expect(logged).not.toContain("@example.com");
  });

  // The reason in the log shows that the check named is the one that refused.
  test.each([
    ["signed with another key", "signature", () => token({}, {}, byAnotherKey)],
    ["signed with a key Google does not publish", "unknown-key", () => token({}, { kid: "other" }, byAnotherKey)],
    ["of alg none", "unsupported-algorithm", () => token({}, { alg: "none" }, unsigned)],
    [
      "of HS256 signed with the public key",
      "unsupported-algorithm",
      () => token({}, { alg: "HS256" }, byPublicKeyAsSecret),
    ],
    ["of another issuer", "issuer", () => token({ iss: "https://accounts.example.com" })],
    ["for another audience", "audience", () => token({ aud: "stranger.example" })],
    ["that expired", "expired", () => token({ exp: seconds() - 120 })],
    ["without an expiry", "expired", () => token({ exp: undefined })],
    ["that is not valid yet", "not-yet-valid", () => token({ nbf: seconds() + 120 })],
    ["whose email is not verified", "email-unverified", () => token({ email_verified: false })],
    [
      "of another account whose email is not verified",
      "email-unverified",
      () => token({ email: "somebody@example.com", email_verified: false }),
    ],
    ["that is no token", "malformed", async () => "not-a-jwt"],
  ])("answers 401 to a token %s", async (_name, reason, make) => {
    const bearer = await make();
    expect(await send(worker, settings, bearer)).toEqual(unauthorized);
    expect(logged).toContain(`"reason":"${reason}"`);
    expect(logged).not.toContain(bearer);
    expect(logged).not.toContain("@example.com");
  });

  test("answers 401 without a token, to an unknown path and method as to a known one", async () => {
    expect(await send(worker, settings)).toEqual(unauthorized);
    expect(await send(worker, settings, undefined, "/api/v1/nothing")).toEqual(unauthorized);
    expect(await send(worker, settings, undefined, "/api/v1/version", "POST")).toEqual(unauthorized);
    expect(await send(worker, settings, await token(), "/api/v1/nothing")).toMatchObject({ status: 404 });
  });
});

test.each([
  ["no settings", {}],
  ["empty settings", { APP_GOOGLE_CLIENT_IDS: "", APP_ALLOWED_EMAIL: "" }],
  ["no client ID", { ...settings, APP_GOOGLE_CLIENT_IDS: "" }],
  ["an empty client ID", { ...settings, APP_GOOGLE_CLIENT_IDS: "client.example," }],
  ["no allowed address", { ...settings, APP_ALLOWED_EMAIL: "" }],
])("a Worker with %s answers 401 to a valid token, every time", async (_name, bindings) => {
  expect(await send(worker, bindings, await token())).toEqual(unauthorized);
  expect(await send(worker, bindings, await token())).toEqual(unauthorized);
  expect(await send(worker, bindings, await token({ email: "" }))).toEqual(unauthorized);
  expect(network).not.toHaveBeenCalled();
});

test.each([
  ["cannot be reached", () => Promise.reject(new Error("unreachable"))],
  ["are answered with an error", async () => new Response("", { status: 503 })],
])("answers 401 to a valid token when Google's keys %s", async (_name, answer) => {
  network = replaceNetwork(answer);
  expect(await send(worker, settings, await token())).toEqual(unauthorized);
  expect(network).toHaveBeenCalledTimes(1);
  expect(logged).toContain('"reason":"keys-unavailable"');
});
