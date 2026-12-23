# GitHub writes spike

Throwaway code, outside every component and not built by CI. It asks whether the Outbound Worker
can let a container push and write issues without holding a credential, and refuse everything a
session may not do. The answer is in `RESULT.md`.

`src/policy.ts` is the list of allowed writes, `src/sandbox.ts` the interception and the
container, `run.sh` the checks.

## Run

Needs a Cloudflare account with Containers, Docker, and a GitHub App (contents, issues and pull
requests write) installed only on a scratch repository named by `REPO` in `wrangler.jsonc`.

```bash
npm install && npm test && npm run check
(umask 077; printf 'RUNNER_TOKEN=%s\nGITHUB_TOKEN=\n' "$(openssl rand -hex 32)" > .env.spike)
node mint-token.mjs <app-client-id> <private-key.pem>   # valid for one hour
npx wrangler deploy --secrets-file .env.spike
set -a; . ./.env.spike; set +a
WORKER=https://github-writes-spike.<subdomain>.workers.dev ./run.sh
```

## Clean up

```bash
npx wrangler delete
npx wrangler containers list          # then: npx wrangler containers delete <id>
rm .env.spike
```

Delete the scratch repository, the GitHub App and its private key.
