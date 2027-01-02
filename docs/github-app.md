# Setting up the Factory App

From the GitHub App to a passing check. The server acts on GitHub only as the Factory App
([ADR 0033](adr/0033-the-server-acts-on-github-only-as-the-factory-app.md)). No route of the server
reaches GitHub: `agtk-factory-api github check` is what uses these settings. What the App's key can do is
in the [threat model](THREAT_MODEL.md#the-factory-app).

## 1. The App

Edit `agtk-factory-app` under **Settings**, **Developer settings**, **GitHub Apps**, or create it there.
Set these repository permissions:

| Permission | Access |
|---|---|
| Issues | Read and write |
| Contents | Read and write |
| Pull requests | Read and write |
| Workflows | Read and write |
| Checks | Read-only |
| Commit statuses | Read-only |
| Actions | Read-only |
| Metadata | Read-only |

Workflows is there for merging a pull request that changes `.github/workflows`; GitHub's documentation
does not say whether the merge needs it.

Leave the webhook inactive. No client secret is needed. Put the App on no ruleset's bypass list.

## 2. The installation

Install the App on each account whose repositories it is to act on. After a change of the App's
permissions, each installation's owner accepts the new ones.

## 3. The key

On the App's page, note the client ID (the app ID works too) and generate a private key, which downloads a
PEM file. Keep the file outside the repository and `chmod 600` it. The key is for the check only, and is
[removed after it](#6-removing-the-key).

## 4. The settings

The key goes in `source/server/.dev.vars`, which git ignores. At the root of the repository, make it readable
by you alone:

```sh
touch source/server/.dev.vars
chmod 600 source/server/.dev.vars
```

Then add to it:

```sh
APP_GITHUB_APP_ID=<client ID>
APP_GITHUB_ALLOWED_OWNERS=<account>,<account>
```

Then, from the repository root, append the key, as base64 on one line. The command prints nothing:

```sh
printf '\nAPP_GITHUB_PRIVATE_KEY=%s\n' "$(base64 < <key file>.pem | tr -d '\n')" >> source/server/.dev.vars
```

The values take no quotes. `APP_GITHUB_ALLOWED_OWNERS` names the accounts the App acts for, separated by
commas, in any case. It has to be set, and an empty value allows nobody.

## 5. The check

Open a throwaway issue, with no `agtk:` label, in a repository of an allowed account that the App is
installed on. The check refuses an issue that still carries the label `factory-check`: an earlier check
left it changed, so restore its title, body and state by hand and remove the label first. Then, from the repository root:

```sh
gmake check-server-github REPO=<owner/repo> ISSUE=<number>
```

It lists the App's repositories, adds the label `factory-check`, edits the title and body, closes and
reopens the issue and asks for a token with `issues: read`, of which it prints only the expiry. Then it
restores the title, body and state and removes the label. The repository keeps the `factory-check` label.
When the restore fails, the label stays on the issue: restore the issue by hand from the printed title and
body, reopen or close it as it was, and then remove the label `factory-check`.

It prints the original title and body and each step's outcome. The title and body are printed quoted, as Go
string literals, with `\n` for a line break, so a restore by hand undoes the escapes: leave out the
surrounding quotes, and turn each `\r\n` or `\n` into a line break, `\t` into a tab, `\"` into `"` and `\\`
into `\`. One interrupt still restores the issue; a
second ends the check at once: restore by hand from the printed title and body, reopen or close the issue
as it was, and remove the label `factory-check`.

## 6. Removing the key

Only the check uses the key. Once the check has passed, and any restore by hand is done:

1. Remove the `APP_GITHUB_PRIVATE_KEY` line from `source/server/.dev.vars`.
2. Delete the downloaded PEM file.
3. On the App's settings page, delete that key. GitHub does not delete an App's only key: when it is the
   only one, generate another first, and delete the PEM file that downloads without using it.

A later check starts from a new key, as in [section 3](#3-the-key).
