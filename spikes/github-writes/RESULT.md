# GitHub writes through the Outbound Worker: result

A container holding only a placeholder can push with `git` and use `gh`, and the Outbound Worker
can refuse every write that is not named. Sessions on a Factory host can have direct access to
GitHub.

Date run (UTC): 2026-12-23
Deployed on Cloudflare Containers, instance type `standard-1`, with `wrangler` 4.163.0,
`@cloudflare/sandbox` 1.0.3, `gh` 2.108.0, `agtk` 0.34.0 and Debian trixie's `git`.
Credential: an installation token of a throwaway GitHub App (contents, issues and pull requests
write; checks and actions read), narrowed to one private scratch repository.

## Verdicts

| Question | Verdict |
| --- | --- |
| Does `git push` work with a placeholder, and `gh`? | yes |
| Can the Worker see what a push changes? | yes |
| Can it tell one `gh` call from another? | yes, for REST and GraphQL |
| Can it tell labels apart? | yes |
| What does refusal cost? | nothing measurable on a push or a REST call; about 0.3 s on a call that applies a label by ID |

## What was run

`run.sh`, against the deployed Worker, once in `inject` mode (the token is added, nothing is
checked) and once in `enforce` mode.

**Credential.** `git clone`, `git push`, `gh` and `agtk backlog labels sync` all worked. The
container's only credential in its environment was `GH_TOKEN=ghp_placeholder_not_a_real_token`;
`git` needed no credential at all, because the Worker sets the header on every request. The
filesystem and `/proc/*/environ` were not searched: the token is never sent to the container.
A host off the list answered 403.

**Pushes.** Passed: the session branch, `mockups`, and a 3 MB push. Refused: `main`, another
branch, a tag, deleting `mockups`, a push of the session branch together with `main`, and a 3 MB
push to `main`. `main` still had only its first commit afterwards. The Worker reads the command
list at the head of the `git-receive-pack` body and streams the pack behind it.

**Calls.** The `gh` commands of `plan-initiative`, `write-feature`, `detail-feature` and
`detail-backlog-item` passed, and so did `gh pr create`. They reach GitHub as:

| GraphQL mutation | Input fields |
| --- | --- |
| `createIssue` | `repositoryId`, `title`, `body`, `labelIds`, `projectIds` |
| `updateIssue` | `id`, `body` or `title` |
| `addComment` | `subjectId`, `body` |
| `addLabelsToLabelable`, `removeLabelsFromLabelable` | `labelableId`, `labelIds` |
| `createPullRequest` | `repositoryId`, `baseRefName`, `headRefName`, `title`, `body`, `draft`, `maintainerCanModify` |

REST writes: `POST /labels`, `POST /issues/N/sub_issues`,
`POST /issues/N/dependencies/blocked_by`, and `PATCH /issues/N` (from `gh api`).

Refused: closing an issue, merging a pull request (REST `PUT` and GraphQL), and one GraphQL
document holding an allowed `addComment` beside a `closeIssue`. The issue stayed open with no
comment.

**Labels.** `agtk:queued` and `agtk:feature-queued` were refused on an existing issue;
`agtk:queued` also on a new issue, through `gh issue create` and both REST routes, and through
renaming another label to it. `agtk:stub` was removed. No issue carried a queue label
afterwards.

**Cost.** Median of 15, timed inside the container.

| Operation | `inject` | `enforce` |
| --- | --- | --- |
| `git push` of an empty commit | 1243 ms | 1243 ms |
| `gh api` REST `PATCH` | 813 ms | 832 ms |
| `gh issue comment` | 997 ms | 984 ms |
| `gh issue edit --add-label` | 1350 ms | 1679 ms |
| refused push | | 336 ms |
| refused call | | 98 ms |

Both modes pass through the Worker, so the cost of interception itself is not in these figures.

## What this changes in the items that rest on it

- **The code App cannot write issues (#23).** Its maximum is contents and pull-requests write,
  checks and actions read, and the Factory App has no access to code. A planning session does
  both. Decided: the code App gets issue write, so a session holds one token. #23, #83 and #84
  carry that.
- **Labels arrive as node IDs (#84).** `gh` sends `labelIds`, so the Worker asks GitHub for the
  names before deciding, which is the 0.3 s above. A cache of ID to name removes most of it.
- **The list is of fields, not only of operations (#84).** `gh issue create --label` sends
  `projectIds`, which is allowed only empty. A later `gh` can send new fields, which are then
  refused, so the list is tied to the image's `gh` version.
- **Renaming a label applies it (#84).** `PATCH /labels/{name}` with `new_name` queues every item
  carrying the old label, so renaming is refused.
- **A force push to an allowed branch passes.** The command list does not say whether a push
  drops commits. On `mockups` that can orphan a picture a Feature pins to a commit. Protect the
  branch in GitHub, or have the Worker compare the two commits (#84).
- **A refused push does not say why.** `git` prints `HTTP 403` and `Everything up-to-date`, and
  exits 1. Answering with a `report-status` rejection would show the reason (#84).
- **A title or body edit is allowed on any issue of the repository**, queued ones included. What
  stops an edited body being acted on is `agtk backlog verify`, not this list.
- **The token lasts an hour** and has to be re-minted for a longer session (#23).

## The real list refuses what it does not understand (#84)

The spike's policy checks the fields it recognises and lets other shapes through. A review of the
code found four:

- A GraphQL variable's declared default is applied by GitHub and not read by the check, so a
  mutation that omits such a variable gets past the label and project checks. This is a hole in
  the spike's code.
- `variables` sent as a JSON string hides every value from the check.
- A method-override header is forwarded, so the method GitHub runs may not be the one checked.
- A `GET` is allowed unchecked, `/graphql` included.

The last three matter only if GitHub honours such a request, which was not tried. The code here is
not hardened against any of the four.

## Not established

- The calls are replayed from the skills' instructions, not recorded from a model running
  `/detail-feature` or `/plan-initiative`. A model that reaches for another command is refused.
- Git LFS, submodules and `gh` commands outside the replayed set.
- Which response headers or bodies could carry the token back; responses are not redacted.
- A request in flight while the token is re-minted.
