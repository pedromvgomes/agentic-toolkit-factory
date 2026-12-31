# Deploying the server

The server's three Workers run on Cloudflare: `agtk-factory-api`, `agtk-factory-github-sync` and
`agtk-factory-sessions`, with two D1 databases, `agtk-factory-github` for the copy of GitHub's data and
`agtk-factory` for the queue, runs and answers. Only `api` has a public address,
`https://agtk-factory-api.<subdomain>.workers.dev`, on the account's free `workers.dev` subdomain.

A release of `source/server` deploys nothing. The maintainer dispatches
[`deploy_workers.yml`](../.github/workflows/deploy_workers.yml) with the release's tag
([ADR 0012](adr/0012-the-worker-deploys-from-a-toleo-release.md)).

## Set up, once

Only a person can take these steps. They need Node.js 22.18 or later, pnpm, GNU Make 4.3 or later and `jq`.

1. Create a Cloudflare account for the Factory alone, and register its `workers.dev` subdomain (Workers &
   Pages in the dashboard). An API token reaches every Worker and database of its account, so an account
   that holds nothing else is what limits the token to the Factory.
2. Create the databases:

   ```bash
   gmake install-server
   cd source/server/workers/api
   node_modules/.bin/wrangler login
   node_modules/.bin/wrangler d1 create agtk-factory-github
   node_modules/.bin/wrangler d1 create agtk-factory
   ```

   Their ids stay out of the repository: the deploy looks them up by name. `wrangler login` keeps a
   credential on the machine that reaches the whole account, so end it with `node_modules/.bin/wrangler
   logout`.
3. Create an API token with the account permissions **Workers Scripts: Edit** and **D1: Edit**, on the
   Factory's account only.
4. In the repository, make sure the environment `release` allows only `main`, and give it:

   | Kind | Name | Value |
   |---|---|---|
   | secret | `CLOUDFLARE_API_TOKEN` | the token of step 3 |
   | secret | `CLOUDFLARE_ACCOUNT_ID` | the account's id |
   | variable | `API_HOST` | `agtk-factory-api.<subdomain>.workers.dev`, without `https://`; `api` answers 421 on another host name |

5. Make a release (merge the pull request `toleo release` opens) and deploy it, as below.
6. Set the Workers' secrets. A deploy keeps them, and until they are set `api` refuses everybody.

## Secrets

| Worker | Secret | Value |
|---|---|---|
| `api` | `APP_GOOGLE_CLIENT_IDS` | the OAuth client IDs a Google ID token may be issued for, separated by commas |
| `api` | `APP_ALLOWED_EMAIL` | the one Google account that is let in |

`github-sync` and `sessions` have none. [The sign-in script's README](../source/server/workers/api/scripts/README.md)
says how to get a client ID and a token. The deployed server gets a Desktop client of its own, never one used
with an `http` loopback server ([why](google-sign-in.md#2-the-desktop-client)). Set each secret from `source/server/workers/api`, which asks for the value
instead of taking it on the command line, between `wrangler login` and `wrangler logout`:

```bash
node_modules/.bin/wrangler secret put APP_GOOGLE_CLIENT_IDS
node_modules/.bin/wrangler secret put APP_ALLOWED_EMAIL
```

## Deploy

```bash
gh workflow run deploy_workers.yml --ref main -f tag=source/server/vX.Y.Z
```

The workflow migrates both databases, then deploys `github-sync`, `api` and `sessions`, in that order because
`api` calls `github-sync`. The Workers are not replaced in the same instant, so a migration works with the
version before it. Only the newest release deploys, so running an older deploy again changes nothing. A
commit that touches only `contracts/` counts for no module: `toleo release --force source/server` releases it.

To check a deploy, ask `GET https://<API_HOST>/api/v1/version` with a Google ID token: it answers the
release's version and commit.

## When a deploy fails

The steps run in order and stop at the first failure. A migration that fails is rolled back, and those applied
before it stay. A Worker not yet reached runs the version before, which works with the newer database. Fix the
cause and dispatch the same tag again: applied migrations are skipped, and deploying a Worker again is safe.

## Roll back

A version carries the secrets it was made with, and changing a secret makes a version that has no release tag.
In the folder of each Worker the bad release reached, between `wrangler login` and `wrangler logout`, list its
versions, take the one made just before the first that is tagged with the bad release, and name it:

```bash
node_modules/.bin/wrangler versions list
node_modules/.bin/wrangler rollback <version-id>
```

Without an id wrangler takes the deployment just before, which may be a change of a secret and not a release.
Leave a Worker the deploy did not reach as it is. A rollback brings back the chosen version's secrets, whose
values cannot be read. Wrangler names the secrets that changed since that version and asks whether to go on:
for `api`, answer no and fix forward, so that a withdrawn account is not let in again. `wrangler secret put`
is refused while the newest version is not the deployed one, so secrets are set again only after the next
release is deployed. No database is restored: migrations stay, which the previous version works with. Then fix
forward with a new release. D1's [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)
restores a database's data.

## The free plan

The server runs on Cloudflare's free plan, which charges nothing. Past a limit, requests fail until the limit
resets, at midnight UTC for the daily ones. The limits that matter:

| Limit | Free plan |
|---|---|
| Worker requests | 100,000 a day |
| CPU time of a request | 10 ms |
| D1 rows read | 5 million a day |
| D1 rows written | 100,000 a day |
| D1 storage | 500 MB a database, 5 GB in all |

Cloudflare's pages have the current numbers:
[Workers](https://developers.cloudflare.com/workers/platform/limits/) and
[D1](https://developers.cloudflare.com/d1/platform/pricing/). The dashboard shows how close the account is,
under each Worker's **Metrics** and each database's **Metrics**. A request over a limit is answered with a
Cloudflare error, such as 1027 for the daily requests or 1102 for CPU time, not with the API's own error.
The Mac app shows it as an error of the Factory.

To move to the paid plan, at 5 USD a month, choose **Workers Paid** under **Workers & Pages > Plans** in the
dashboard. Nothing in the repository changes.
