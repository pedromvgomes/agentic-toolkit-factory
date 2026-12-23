// Writes a one-hour installation token, narrowed to the scratch repository, into .env.spike.
// Usage: node mint-token.mjs <app-id> <private-key.pem>. The key stays on this machine.
import { createSign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const [appId, keyPath] = process.argv.slice(2);
if (!appId || !keyPath) throw new Error("usage: node mint-token.mjs <app-id> <private-key.pem>");
const repo = /"REPO": "([^"]+)"/.exec(readFileSync("wrangler.jsonc", "utf8"))[1];

const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: appId })}`;
const jwt = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(readFileSync(keyPath), "base64url")}`;

async function api(path, init) {
	const response = await fetch(`https://api.github.com${path}`, {
		...init,
		headers: { authorization: `Bearer ${jwt}`, "user-agent": "github-writes-spike" },
	});
	if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
	return response.json();
}

const installation = await api(`/repos/${repo}/installation`);
const { token, expires_at } = await api(`/app/installations/${installation.id}/access_tokens`, {
	method: "POST",
	body: JSON.stringify({ repositories: [repo.split("/")[1]] }),
});
const env = readFileSync(".env.spike", "utf8").replace(/^GITHUB_TOKEN=.*$/m, `GITHUB_TOKEN=${token}`);
writeFileSync(".env.spike", env);
console.log(`token written, expires ${expires_at}`);
