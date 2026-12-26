# Acting on GitHub as the maintainer: spike

Throwaway code, outside every component and not built by CI. It asks whether what a program does
through a GitHub App's user token counts as the maintainer's own. The answer is in `RESULT.md`.

`probe.mjs` holds the tests, one phase per question. `seed/` is the content of the test repository:
the two checks the real repositories require, the lydite clearance, a workflow that starts on a
release, and `probe.yml`, which runs a phase in GitHub Actions. A Claude cloud session cannot run
`probe.mjs` itself, because its network replaces the token on every call to GitHub.

## Run

1. Create a public repository. Rulesets need a paid plan on a private one.
2. Register a GitHub App with device flow and expiring user tokens on, and write access to
   administration, actions, contents, issues, pull requests, secrets, statuses and workflows.
   Install it on the test repository only.
3. Save a client secret of the App as the Actions secret `APP_CLIENT_SECRET`, and put its client ID
   in `seed/.github/workflows/probe.yml`.
4. Push `seed/` and `probe.mjs` to `main`, then push `main` to a branch per phase, one at a time:
   `run/login`, `run/setup`, `run/trust`, `run/pulls`, `run/clear`, `run/release`, `run/renew`,
   `run/end`. `login` writes a code to the issue "Results", which the maintainer enters at
   <https://github.com/login/device>. Every phase writes its findings there.

`login` stores the token as the Actions secret `APP_TOKENS`. No phase prints one.

## Clean up

Delete the test repository and the GitHub App.
