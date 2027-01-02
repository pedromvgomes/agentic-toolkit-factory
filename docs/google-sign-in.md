# Signing the Mac app in with Google

From no Google project to a signed-in app. The app signs in through your own browser, and the Factory's
server lets in one Google account ([ADR 0005](adr/0005-people-sign-in-with-google-and-callers-sign-webhooks.md)).

The server runs on your Mac with `gmake dev-server`; nothing in the repository deploys one. It answers only
its version: a signed-in app reaches it, and every screen's read is refused as not implemented.

## 1. The consent screen

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project or pick one.
2. Open **Google Auth Platform** and set up the consent screen: an app name, your address as the support
   and contact address, and the audience **External**.
3. While the app is in testing, add your account as a test user under **Audience**. To check that another
   account is refused, add a second account of yours as a test user too: Google stops any account that is
   not one before the Factory sees it.

The app asks for `openid`, `email` and `profile` only.

## 2. The Desktop client

Under **Clients**, create a client of the type **Desktop app** and download its JSON. It holds the
`client_id` and the `client_secret`. Keep the file outside the repository and `chmod 600` it.

A client used with an `http` loopback `server.url`, as here, is for local development only: whoever listens
on that port receives the ID token, and every server that lists the client ID accepts it. A deployed server
gets a Desktop client of its own.

## 3. The server

The settings go in `source/server/.dev.vars`, which git ignores. At the root of the repository, make it readable
by you alone, because it can hold secrets:

```sh
touch source/server/.dev.vars
chmod 600 source/server/.dev.vars
```

Then write in it:

```sh
APP_GOOGLE_CLIENT_IDS=<client ID>
APP_ALLOWED_EMAIL=<your address>
```

`APP_GOOGLE_CLIENT_IDS` is the list of client IDs the server accepts, separated by commas. The client ID
of step 2 goes in it here, and never in that of a deployed server. `APP_ALLOWED_EMAIL` must be an address
Google is authoritative for: an `@gmail.com` address, or one in a Google Workspace domain you control
([why](THREAT_MODEL.md#entry-points-of-the-api)).

Each line is `KEY=VALUE`, read as text: quotes and spaces around a value are part of it. `dev-server`
gives these to `api` only.

At the root of the repository, with GNU Make 4.3 or newer and the Go version of `source/server/go.mod`:

```sh
gmake dev-server
```

`api` listens on port 8787 of `127.0.0.1` and `[::1]`, which `http://localhost:8787` reaches, and does not
start when another program holds one of them. Leave it running. After a change to `.dev.vars`, start it
again.

With mock data off and a loopback `server.url`, run the app only while your own `dev-server` holds port
8787. Otherwise the app sends the ID token to whatever program listens there, another account's included.

- Before you open the app, start `dev-server` and check that `api` listens on port 8787.
- Before you stop `dev-server`, quit the app with **Quit Factory** in the menu bar, or turn mock data on.
- While `server.url` is a loopback address, leave **Open at login** off, or mock data on.

## 4. The app's settings

The app's daemon reads `~/Library/Application Support/agtk-factory-app-daemon/config.yaml`. Make it
readable by you alone, because it holds the client secret:

```sh
folder="$HOME/Library/Application Support/agtk-factory-app-daemon"
mkdir -p "$folder"
touch "$folder/config.yaml"
chmod 600 "$folder/config.yaml"
open -e "$folder/config.yaml"
```

```yaml
server:
  url: http://localhost:8787
google:
  client_id: <client ID>
  client_secret: <client secret>
```

`server.url` is an origin with no path and no trailing slash: `https`, or `http` on a loopback address. With
an `http` loopback address, `client_id` is that of a client for local development only, which no deployed
server lists, because whoever listens on the port receives the ID token. For a deployed server, use its
`https` origin and its own Desktop client.

The daemon reads the file once, when it starts. After a change, choose **Quit Factory** in the menu bar
and open the app again; closing the window leaves the daemon running.

## 5. Sign in

[Install the app](../source/app/README.md) and open it, with mock data off. Choose the sign-in button and
finish in the browser within five minutes. The app then shows its window, and Settings names the account
under **Factory**.

When the app cannot sign in, the sign-in screen says why:

- A file that does not set a key, or sets one the daemon does not know: the message names the file and the
  key.
- "This account is not allowed to use the Factory.": the account is not `APP_ALLOWED_EMAIL`.
- "The Factory did not accept the sign-in.": the client ID is not in `APP_GOOGLE_CLIENT_IDS`, or a setting
  of the server is missing or empty. The `dev-server` output names the check that refused the token
  (`token`, `audience` or `email-unverified`), or `keys-unavailable`, which means Google's keys could not
  be fetched. It names none when a setting is missing or empty.
- "The Factory cannot be reached, so nobody was signed in.": nothing answers at `server.url`, or it
  answers with an error.

## Staying signed in, and signing out

The daemon keeps the refresh token in the Keychain, as the item `agtk-factory-app-daemon` /
`google-refresh-token`, and renews the sign-in by itself. It reads and writes that item through
`/usr/bin/security`, so an update of the app asks you nothing
([ADR 0022](adr/0022-the-mac-app-keeps-the-sign-in-through-usr-bin-security.md)).

**Sign out** in Settings removes the item and revokes the grant at Google. The revocation can also end
another sign-in made through the same client.

When Google does not confirm the revocation, the app is signed out all the same and the sign-in screen says
so. The same holds when the server stops allowing the account, which also ends the sign-in and revokes the
grant. The grant may still be live: remove the app's access at
[myaccount.google.com/permissions](https://myaccount.google.com/permissions).

[What to check on a Mac](../source/app/README.md#signing-in) proves the sign-in end to end.
