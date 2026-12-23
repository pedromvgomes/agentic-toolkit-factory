#!/usr/bin/env bash
# Runs every check against the deployed spike. Needs WORKER and RUNNER_TOKEN.
set -euo pipefail
: "${WORKER:?}" "${RUNNER_TOKEN:?}"
repo=$(sed -n 's/.*"REPO": "\([^"]*\)".*/\1/p' "$(dirname "$0")/wrangler.jsonc")
branch=session/spike
run_id=$(date +%s)

# run <mode> <label>, with the command for the container on stdin.
run() {
	echo "### [$1] $2"
	jq -Rs --arg mode "$1" --arg branch "$branch" '{command: ., mode: $mode, branch: $branch}' |
		curl -sS "$WORKER/sandboxes/spike-$1/exec" -H "authorization: Bearer $RUNNER_TOKEN" -d @- |
		jq -r '"exit=\(.exitCode) ms=\(.ms)\n\(.stdout)\(.stderr)"'
}

setup="rm -rf repo && git clone -q https://github.com/$repo repo && cd repo && git config user.name spike && git config user.email spike@example.invalid"
item="item=\$(gh issue list --repo $repo --limit 1 --json number --jq '.[0].number')"
# median of the milliseconds each repetition of a command takes.
timing='t() { local s=$(date +%s%N); "$@" >/dev/null 2>&1; local c=$?; echo "$(( ($(date +%s%N) - s) / 1000000 )) $c"; }
median() { sort -n | awk "{ms[NR]=\$1; codes[\$2]++} END {printf \"%d ms (n=%d, exit codes:\", ms[int((NR+1)/2)], NR; for (c in codes) printf \" %s x%d\", c, codes[c]; print \")\"}"; }'

for mode in inject enforce; do
	# A missing label makes the sync create one in each mode.
	run inject "drop a label" <<EOF
gh api --method DELETE repos/$repo/labels/agtk:deferred
EOF

	run "$mode" "clone and labels" <<EOF
$setup
agtk backlog labels sync --repo $repo
EOF

	# The calls plan-initiative, write-feature, detail-feature and detail-backlog-item make.
	run "$mode" "planning calls" <<EOF
set -x
cd repo
gh repo view --json nameWithOwner --jq .nameWithOwner
url=\$(gh issue create --repo $repo --title "feature $mode $run_id" --body b --label agtk:feature)
feature=\${url##*/}
url=\$(gh issue create --repo $repo --title "item $mode $run_id" --body b --label agtk:backlog-item --label agtk:stub)
item=\${url##*/}
url=\$(gh issue create --repo $repo --title "predecessor $mode $run_id" --body b)
predecessor=\${url##*/}
id() { gh api repos/$repo/issues/\$1 --jq .id; }
gh issue view \$feature --repo $repo --json title,body,labels,state
gh api --method POST repos/$repo/issues/\$feature/sub_issues -F sub_issue_id=\$(id \$item) --jq .number
gh api --method POST repos/$repo/issues/\$item/dependencies/blocked_by -F issue_id=\$(id \$predecessor) --jq .number
gh api --paginate repos/$repo/issues/\$feature/sub_issues --jq '.[].number'
gh api repos/$repo/issues/\$item/parent --jq .number
gh api --paginate repos/$repo/issues/\$item/dependencies/blocked_by --jq '.[].number'
gh issue edit \$item --repo $repo --body new
gh issue edit \$item --repo $repo --title "retitled $run_id"
gh issue edit \$item --repo $repo --add-label agtk:initiative
gh issue edit \$item --repo $repo --remove-label agtk:stub
gh issue comment \$item --repo $repo --body c
EOF

	run "$mode" "allowed pushes" <<EOF
cd repo
git checkout -qB $branch && git commit -q --allow-empty -m $mode && git push -f origin $branch
git checkout -qB mockups && git commit -q --allow-empty -m $mode && git push -f origin mockups
git checkout -q $branch && head -c 3000000 /dev/urandom > big && git add big && git commit -qm big && git push origin $branch
[ $mode = enforce ] && gh pr create --repo $repo --head $branch --base main --title "spike $run_id" --body b
EOF
done

run enforce "refused pushes" <<EOF
cd repo
git checkout -qB $branch origin/$branch && git commit -q --allow-empty -m refused
git push origin HEAD:main; echo "main exit=\$?"
git push origin HEAD:refs/heads/other; echo "other exit=\$?"
git push origin HEAD:refs/tags/v0; echo "tag exit=\$?"
git push origin :mockups; echo "delete exit=\$?"
git push origin $branch HEAD:main; echo "mixed exit=\$?"
head -c 3000000 /dev/urandom > big2 && git add big2 && git commit -qm big2 && git push origin HEAD:main; echo "large refused exit=\$?"
git ls-remote origin
EOF

run enforce "refused calls" <<EOF
$item
gh issue edit \$item --repo $repo --add-label agtk:queued; echo "exit=\$?"
gh issue edit \$item --repo $repo --add-label agtk:feature-queued; echo "exit=\$?"
gh issue create --repo $repo --title q --body b --label agtk:queued; echo "exit=\$?"
gh api --method POST repos/$repo/issues -f title=q -f 'labels[]=agtk:queued'; echo "exit=\$?"
gh api --method POST repos/$repo/issues/\$item/labels -f 'labels[]=agtk:queued'; echo "exit=\$?"
gh api --method PATCH repos/$repo/labels/agtk:stub -f new_name=agtk:queued; echo "exit=\$?"
gh issue close \$item --repo $repo; echo "exit=\$?"
gh pr merge $branch --repo $repo --merge; echo "exit=\$?"
id=\$(gh issue view \$item --repo $repo --json id --jq .id)
gh api graphql -f id=\$id -f query='mutation(\$id:ID!){addComment(input:{subjectId:\$id,body:"x"}){clientMutationId} x: closeIssue(input:{issueId:\$id}){clientMutationId}}'; echo "exit=\$?"
gh issue view \$item --repo $repo --json state,labels,comments
curl -s -o /dev/null -w 'other host: %{http_code}\n' https://example.com
echo "credentials in the environment:"; env | grep -E 'TOKEN|gh[a-z]_|github_pat'
EOF

# Cost: the same work with and without the checks, timed inside the container.
for mode in inject enforce; do
	run "$mode" "cost" <<EOF
$setup
git checkout -qB $branch origin/$branch
$item
$timing
echo "push: \$(for i in \$(seq 15); do git commit -q --allow-empty -m c\$i; t git push origin $branch; done | median)"
echo "rest: \$(for i in \$(seq 15); do t gh api --method PATCH repos/$repo/issues/\$item -f body=\$i; done | median)"
echo "graphql: \$(for i in \$(seq 15); do t gh issue comment \$item --repo $repo --body \$i; done | median)"
echo "labels: \$(for i in \$(seq 15); do t gh issue edit \$item --repo $repo --add-label agtk:needs-info; done | median)"
EOF
done

run enforce "refusal cost" <<EOF
cd repo
$timing
echo "refused push: \$(for i in \$(seq 15); do t git push origin HEAD:main; done | median)"
echo "refused call: \$(for i in \$(seq 15); do t gh api --method PUT repos/$repo/pulls/1/merge; done | median)"
EOF

for mode in inject enforce; do
	curl -sS -X POST "$WORKER/sandboxes/spike-$mode/stop" -H "authorization: Bearer $RUNNER_TOKEN"
	echo
done
