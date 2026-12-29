# Acting as the maintainer through the App's user token: result

Run on 2026-12-29 on the maintainer's machine against two public scratch repositories, with the
`agtk-factory-app` GitHub App itself, installed on them, rather than a throwaway App.
`results.log` holds every answer.

The App therefore held at least Contents, Issues and Pull requests write during the run: its user
token created branches, wrote files and merged. That is more than `docs/adr/0003` gives the Factory
App. The maintainer decided on one GitHub App, and #90 records the decision that replaces that ADR.
The run did not record the App's full permission list.

| Question | Verdict |
| --- | --- |
| Are the author, the editor and the queuer each reported as a User, and does `agtk backlog verify` trust the item? | Yes. All three are `User` `pedromvgomes`, and verify trusts the item. REST also names the App in `performed_via_github_app`. |
| Does resolving a review thread work? | Yes. `resolvedBy` is the maintainer. |
| Does `/lydite clear` clear a referral? | Yes. `lydite/referral` goes from `pending` to `success`, although the comment names the App. |
| Does approving and merging work? | Yes. A bot's pull request is approved as the maintainer, and `merged_by` is the maintainer. The ruleset requires no approval, so whether this approval satisfies a required review is not tested. |
| Do a release pull request's workflows start on merge? | Yes. The `push` run starts with the maintainer as triggering actor. |
| Does the token carry the maintainer's ruleset bypass? | Yes. A pull request merges while `lydite/referral` is `pending`. The ruleset gives both the admin role and the maintainer a bypass; which of the two applies is not tested. |
| What about approving the maintainer's own pull request? | Refused with 422. |
| Can a session's token be narrowed, and do its writes still count? | Yes, with a limit. It writes as the maintainer, and is refused a label in the other repository and a branch without `contents`. It still opens an issue in the other repository, which is public. A private repository is not tested. |
| Does it renew, and what does ending the connection do? | It renews without the client secret; the old token then answers 401. The narrowed token still answers a read of the public repository with 200, which does not prove it alive; a write with it after a renewal is not tested. Deleting the grant (204) leaves the user token and the narrowed token answering 401. |

Lifetimes reported: user token 8 hours, refresh token 15724799 seconds (about 182 days), narrowed
token 8 hours. Expiry itself is not observed.

## What was run

`setup`, `login`, `trust`, `actions`, `narrow`, `lifetime`, `disconnect`, in that order.

- `actions` ran twice. The first run waited for a `failure` referral status, while lydite publishes
  `pending`, and was stopped; its entries and pull request are the first set in the log.
- `narrow` ran twice, once on its own and once inside `disconnect`. The label writes are only in the
  second.
- The log's `scoped token after refresh` entry is a read of the public repository. `lifetime` in
  `spike.mjs` tries a write instead, logged as `scoped token writing after refresh`, which has not
  been run.
- The `lydite` workflow's `plan`, `scan` and merge jobs fail on the scratch repository. Neither
  required check comes from them, and the cause is not investigated.
