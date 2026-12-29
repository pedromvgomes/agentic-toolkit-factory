# Acting on GitHub as the maintainer through the App's user token

This is a throwaway spike. Its code lives under `spikes/`, outside `source/`, outside every
lydite component, and is not built or tested by CI. It answers whether what is done with a GitHub
App's user token counts as the maintainer's own, and records it in `RESULT.md`.

It runs on the maintainer's machine. A Claude Code cloud session cannot run it: its proxy puts its
own credential on every call to `api.github.com`, so no answer would be about the App's token.

Needs Node 22 or later, `agtk`, and `gh` signed in as the maintainer with the `workflow` scope
(`gh auth refresh -s workflow`).

## 1. Two scratch repositories

Public, so that rulesets apply on every plan and the reusable workflows run.

```bash
gh repo create agtk-spike-user-token --public --add-readme
```

```bash
gh repo create agtk-spike-user-token-other --public --add-readme
```

## 2. A throwaway GitHub App

At <https://github.com/settings/apps/new>:

- any name and homepage URL; **Enable Device Flow** on; **Expire user authorization tokens** left on;
  webhook off.
- Repository permissions: Contents, Issues, Pull requests and Commit statuses *read and write*;
  Actions and Checks *read*.
- "Only on this account".

Then generate a client secret, and install the App on the two scratch repositories only.

## 3. Run

```bash
cd spikes/github-as-maintainer
export CLIENT_ID=<the App's client ID>
read -rs CLIENT_SECRET && export CLIENT_SECRET
export REPO=<you>/agtk-spike-user-token OTHER_REPO=<you>/agtk-spike-user-token-other
```

In this order:

```bash
node spike.mjs setup       # workflows, the ruleset and labels, with your own gh login
node spike.mjs login       # authorise the App; the token goes to .env.spike
node spike.mjs trust       # create, edit, queue, verify
node spike.mjs actions     # threads, lydite clearance, approvals, merges; takes several minutes
node spike.mjs narrow      # a token narrowed to one repository and to issues
node spike.mjs lifetime    # renew
node spike.mjs disconnect  # delete the grant, then try the tokens
```

Expiry needs a separate `login` after these steps, with neither `lifetime` nor `disconnect` run
until the check is done, since both end a token early. Try the `access_token` in `.env.spike` on
`https://api.github.com/user` shortly before its 8 hours are up (expect 200) and again after them
(expect 401), before cleaning up.

`setup` runs once on a repository. `results.log` holds every answer and no token; commit it, or
paste it into a session, to have `RESULT.md` written from it.

## 4. Clean up

Delete the App, the two repositories and `.env.spike`.
