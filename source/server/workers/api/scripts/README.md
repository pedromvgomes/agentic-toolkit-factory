# Signing in to the `api` Worker

`google-id-token.ts` prints a Google ID token of your account, which the `api` Worker takes as
`Authorization: Bearer <token>`.

## Create the OAuth client

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), pick a project and
   set up its OAuth consent screen if it has none. While the app is in testing, add your account as a test
   user.
2. Create an OAuth client ID of the type **Desktop app**, and download its JSON.
3. The file holds the client secret: keep it outside the repository and `chmod 600` it.

## Run the Worker

Write `source/server/workers/api/.dev.vars`, which git ignores, with the `client_id` of that JSON and your
account's address. `APP_GOOGLE_CLIENT_IDS` takes several IDs, separated by commas.

```sh
APP_GOOGLE_CLIENT_IDS=<client ID>
APP_ALLOWED_EMAIL=<your address>
```

`APP_ALLOWED_EMAIL` must be an address Google is authoritative for: an `@gmail.com` address, or one in a
Google Workspace domain the maintainer controls. The Worker knows the account by that address alone, so
whoever holds a Google account with it is let in. Change the setting before the address or its domain is
given up.

Then, from the repository root, run `gmake dev-server`. The `api` Worker listens on port 8787.

## Get a token

From the repository root, with the path of the JSON at every run:

```sh
token="$(node source/server/workers/api/scripts/google-id-token.ts <path to the client's JSON>)"
printf 'Authorization: Bearer %s\n' "$token" | curl -H @- http://localhost:8787/api/v1/version
```

The token is all the script writes to standard output. The first run signs you in through the browser and
keeps the refresh token in `$XDG_CONFIG_HOME/agtk-factory/google-refresh-token`, or under `~/.config`, with
mode 0600. Delete that file to sign in again.
