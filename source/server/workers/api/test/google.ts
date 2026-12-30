import { resetRootContext } from "@vipengele/ts-core-common/testing";
import type { Worker } from "@vipengele/ts-core-httpserver/cloudflare";
import { vi } from "vitest";

export const settings = {
  APP_GOOGLE_CLIENT_IDS: "other-client.example, client.example",
  APP_ALLOWED_EMAIL: "maintainer@example.com",
};

const rs256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const newKey = () =>
  crypto.subtle.generateKey({ ...rs256, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, [
    "sign",
    "verify",
  ]);

const googleKey = await newKey();
const otherKey = await newKey();

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

type Signature = (content: Uint8Array<ArrayBuffer>) => Promise<ArrayBuffer>;

const signedWith =
  ({ privateKey }: CryptoKeyPair): Signature =>
  (content) =>
    crypto.subtle.sign(rs256, privateKey, content);

export const byAnotherKey = signedWith(otherKey);

/** The signature a verifier accepts that takes the public key, as PEM text, for a shared secret. */
export const byPublicKeyAsSecret: Signature = async (content) => {
  const spki = Buffer.from(await crypto.subtle.exportKey("spki", googleKey.publicKey)).toString("base64");
  const pem = `-----BEGIN PUBLIC KEY-----\n${spki.replace(/.{64}(?!$)/g, "$&\n")}\n-----END PUBLIC KEY-----\n`;
  const hmac = { name: "HMAC", hash: "SHA-256" };
  const secret = await crypto.subtle.importKey("raw", new TextEncoder().encode(pem), hmac, false, ["sign"]);
  return crypto.subtle.sign(hmac, secret, content);
};

export const unsigned: Signature = async () => new ArrayBuffer(0);

export const seconds = () => Math.floor(Date.now() / 1000);

/** A token of the allowed account that is valid but for what is given. A claim of `undefined` is left out. */
export async function token(claims: object = {}, header: object = {}, sign: Signature = signedWith(googleKey)) {
  const payload = {
    iss: "https://accounts.google.com",
    sub: "1234567890",
    aud: "client.example",
    iat: seconds(),
    exp: seconds() + 3600,
    email: settings.APP_ALLOWED_EMAIL,
    email_verified: true,
    ...claims,
  };
  const content = [{ alg: "RS256", kid: "google-key", ...header }, payload]
    .map((part) => base64url(new TextEncoder().encode(JSON.stringify(part))))
    .join(".");
  return `${content}.${base64url(new Uint8Array(await sign(new TextEncoder().encode(content))))}`;
}

/** Puts `answer` in place of the network, and refuses every address but that of Google's keys. */
export function replaceNetwork(answer: () => Promise<Response>) {
  const network = vi.fn((url: string) =>
    url === "https://www.googleapis.com/oauth2/v3/certs" ? answer() : Promise.reject(new Error(`called ${url}`)),
  );
  vi.stubGlobal("fetch", network);
  return network;
}

export async function googleKeys() {
  const jwk = await crypto.subtle.exportKey("jwk", googleKey.publicKey);
  return Response.json({ keys: [{ ...jwk, kid: "google-key", use: "sig" }] });
}

/** The deployed Worker as a new isolate loads it: its settings are unread and it holds no key of Google's. */
export async function newInstance(): Promise<Worker> {
  vi.resetModules();
  resetRootContext();
  return (await import("../src/index.ts")).default;
}

/** Sends a request, and answers its status and its body without the fields that name the request. */
export async function send(worker: Worker, bindings: object, bearer?: string, path = "/api/v1/version", method = "GET") {
  const headers = new Headers(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` });
  const request = new Request(`http://localhost${path}`, { method, headers });
  const response = await worker.fetch(request, bindings, { waitUntil: () => {} });
  const { instance, request_id, ...body } = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body };
}
