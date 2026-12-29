// Asks GitHub whether what is done with a GitHub App's user token counts as the maintainer's own.
// Usage: node spike.mjs <setup|login|trust|actions|narrow|lifetime|disconnect>. See README.md.
// Every answer is appended to results.log, which holds no token.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const { CLIENT_ID, CLIENT_SECRET, REPO, OTHER_REPO } = process.env;
for (const name of ["CLIENT_ID", "CLIENT_SECRET", "REPO", "OTHER_REPO"]) {
	if (!process.env[name]) throw new Error(`${name} is not set`);
}
const [owner, repoName] = REPO.split("/");
const TOKENS = ".env.spike";
const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));
const log = (what, value) => {
	const line = `${new Date().toISOString()} ${what}: ${JSON.stringify(value)}`;
	console.log(line);
	appendFileSync("results.log", `${line}\n`);
};
const gh = () => execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
const saved = () => (existsSync(TOKENS) ? JSON.parse(readFileSync(TOKENS, "utf8")) : {});
const save = (values) => writeFileSync(TOKENS, JSON.stringify({ ...saved(), ...values }), { mode: 0o600 });
const user = () => saved().access_token ?? fail("run `login` first");
function fail(message) {
	throw new Error(message);
}

// Returns {status, data} and never throws on an HTTP status: a refusal is an answer.
async function api(token, method, path, body) {
	const authorization = token === "app"
		? `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`
		: `Bearer ${token}`;
	const response = await fetch(`https://api.github.com${path}`, {
		method,
		headers: { authorization, "user-agent": "github-as-maintainer-spike", accept: "application/vnd.github+json" },
		body: body && JSON.stringify(body),
	});
	const text = await response.text();
	return { status: response.status, data: text ? JSON.parse(text) : {} };
}
async function must(token, method, path, body) {
	const { status, data } = await api(token, method, path, body);
	if (status >= 300) fail(`${method} ${path}: ${status} ${data.message}`);
	return data;
}
const graphql = (token, query, variables) => must(token, "POST", "/graphql", { query, variables });

// Who GitHub says did something.
const actor = (entity) => entity && { login: entity.login, type: entity.type };
const written = (status, data) => ({
	status,
	message: status >= 300 ? data.message : undefined,
	user: actor(data.user),
	app: data.performed_via_github_app?.slug ?? null,
});

async function file(token, branch, path, content) {
	const current = await api(token, "GET", `/repos/${REPO}/contents/${path}?ref=${branch}`);
	return must(token, "PUT", `/repos/${REPO}/contents/${path}`, {
		branch,
		message: `chore: write ${path}`,
		content: Buffer.from(content).toString("base64"),
		sha: current.data.sha,
	});
}
async function pull(token, path) {
	const branch = `spike-${Date.now()}`;
	const main = await must(token, "GET", `/repos/${REPO}/git/ref/heads/main`);
	await must(token, "POST", `/repos/${REPO}/git/refs`, { ref: `refs/heads/${branch}`, sha: main.object.sha });
	await file(token, branch, path, `${branch}\n`);
	return must(token, "POST", `/repos/${REPO}/pulls`, { title: `chore: ${branch}`, head: branch, base: "main" });
}
// Polls until `read` returns something, for at most ten minutes.
async function until(what, read) {
	for (let tries = 0; tries < 60; tries++) {
		const found = await read();
		if (found) return found;
		await sleep(10);
	}
	log(what, "not seen after 10 minutes");
	return null;
}
const statuses = async (sha) => [
	...(await must(user(), "GET", `/repos/${REPO}/commits/${sha}/statuses`)).map((s) => [s.context, s.state]),
	...(await must(user(), "GET", `/repos/${REPO}/commits/${sha}/check-runs`)).check_runs.map((c) => [c.name, c.conclusion]),
];
const state = async (sha, context, wanted) =>
	(await statuses(sha)).find(([name, value]) => name === context)?.[1] === wanted;
async function merge(what, number) {
	const { status, data } = await api(user(), "PUT", `/repos/${REPO}/pulls/${number}/merge`, { merge_method: "squash" });
	const after = await must(user(), "GET", `/repos/${REPO}/pulls/${number}`);
	log(what, { status, message: data.message, merged_by: actor(after.merged_by) });
	return status === 200 ? data.sha : null;
}

const steps = {
	// Uses the maintainer's own `gh` login: nothing here is part of what is being tested.
	async setup() {
		const admin = gh();
		for (const name of ["ci", "lydite", "clearance", "release", "bot-pr"]) {
			await file(admin, "main", `.github/workflows/${name}.yml`, readFileSync(`workflows/${name}.yml`, "utf8"));
		}
		await must(admin, "PUT", `/repos/${REPO}/actions/permissions/workflow`, {
			default_workflow_permissions: "read",
			can_approve_pull_request_reviews: true,
		});
		const me = await must(admin, "GET", "/user");
		await must(admin, "POST", `/repos/${REPO}/rulesets`, {
			name: "as-the-real-ones",
			target: "branch",
			enforcement: "active",
			conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
			bypass_actors: [
				{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "pull_request" },
				{ actor_id: me.id, actor_type: "User", bypass_mode: "always" },
			],
			rules: [
				{ type: "deletion" },
				{ type: "non_fast_forward" },
				{ type: "required_linear_history" },
				{
					type: "pull_request",
					parameters: {
						allowed_merge_methods: ["squash"],
						dismiss_stale_reviews_on_push: true,
						require_code_owner_review: false,
						require_last_push_approval: false,
						required_approving_review_count: 0,
						required_review_thread_resolution: true,
					},
				},
				{
					type: "required_status_checks",
					parameters: {
						strict_required_status_checks_policy: true,
						required_status_checks: [{ context: "ci-gate" }, { context: "lydite/referral" }],
					},
				},
			],
		});
		execFileSync("agtk", ["backlog", "labels", "sync", "--repo", REPO], { stdio: "inherit" });
		log("setup", "done");
	},

	async login() {
		const oauth = async (path, body) =>
			(await fetch(`https://github.com/login/${path}`, {
				method: "POST",
				headers: { accept: "application/json", "content-type": "application/json" },
				body: JSON.stringify({ client_id: CLIENT_ID, ...body }),
			})).json();
		const code = await oauth("device/code", {});
		if (!code.user_code) fail(`device code: ${JSON.stringify(code)}`);
		console.log(`Open ${code.verification_uri} and enter ${code.user_code}`);
		let token;
		do {
			await sleep(code.interval + 1);
			token = await oauth("oauth/access_token", {
				device_code: code.device_code,
				grant_type: "urn:ietf:params:oauth:grant-type:device_code",
			});
		} while (token.error === "authorization_pending" || token.error === "slow_down");
		if (!token.access_token) fail(token.error);
		save({ ...token, scoped_token: undefined });
		log("login", { expires_in: token.expires_in, refresh_token_expires_in: token.refresh_token_expires_in });
	},

	async trust() {
		const created = await api(user(), "POST", `/repos/${REPO}/issues`, { title: "trust", body: "first" });
		log("issue created", written(created.status, created.data));
		const n = created.data.number;
		const edited = await api(user(), "PATCH", `/repos/${REPO}/issues/${n}`, { body: "edited" });
		log("issue edited", { status: edited.status });
		await sleep(5);
		const queued = await api(user(), "POST", `/repos/${REPO}/issues/${n}/labels`, { labels: ["agtk:queued"] });
		log("agtk:queued applied", { status: queued.status, message: queued.data.message });
		const record = await graphql(user(), `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){
			author{__typename login}
			userContentEdits(first:10){nodes{editor{__typename login}}}
			timelineItems(first:10,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{actor{__typename login} label{name}}}}
		}}}`, { owner, name: repoName, n });
		log("GraphQL record", record.errors ?? record.data.repository.issue);
		try {
			const out = execFileSync("agtk", ["backlog", "verify", `${REPO}#${n}`], {
				encoding: "utf8",
				env: { ...process.env, GH_TOKEN: user() },
			});
			log("agtk backlog verify", { trusted: true, first: out.split("\n")[0] });
		} catch (error) {
			log("agtk backlog verify", { trusted: false, stderr: String(error.stderr) });
		}
	},

	async actions() {
		// A pull request of the maintainer's own, opened with the user token.
		const own = await pull(user(), `own-${Date.now()}.txt`);
		log("own pull request opened", { number: own.number, author: actor(own.user) });
		const approval = await api(user(), "POST", `/repos/${REPO}/pulls/${own.number}/reviews`, { event: "APPROVE" });
		log("approve own pull request", written(approval.status, approval.data));
		const path = (await must(user(), "GET", `/repos/${REPO}/pulls/${own.number}/files`))[0].filename;
		const note = await api(user(), "POST", `/repos/${REPO}/pulls/${own.number}/comments`, {
			body: "thread to resolve", commit_id: own.head.sha, path, line: 1,
		});
		log("review comment", written(note.status, note.data));
		const threads = await graphql(user(), `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){reviewThreads(first:5){nodes{id}}}}}`,
			{ owner, name: repoName, n: own.number });
		const resolved = await graphql(user(), `mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved resolvedBy{login}}}}`,
			{ id: threads.data.repository.pullRequest.reviewThreads.nodes[0].id });
		log("resolve review thread", resolved.errors ?? resolved.data.resolveReviewThread.thread);
		await until("referral", () => state(own.head.sha, "lydite/referral", "pending"));
		log("statuses before clearing", await statuses(own.head.sha));
		const clear = await api(user(), "POST", `/repos/${REPO}/issues/${own.number}/comments`, { body: "/lydite clear" });
		log("/lydite clear", written(clear.status, clear.data));
		await until("clearance", () => state(own.head.sha, "lydite/referral", "success"));
		await until("ci-gate", () => state(own.head.sha, "ci-gate", "success"));
		log("statuses after clearing", await statuses(own.head.sha));
		await merge("merge own pull request", own.number);

		// Somebody else's pull request, to approve.
		const since = new Date(Date.now() - 5000).toISOString();
		await must(user(), "POST", `/repos/${REPO}/issues`, { title: "open a bot pull request", labels: ["spike:bot-pr"] });
		const bot = await until("bot pull request", async () =>
			(await must(user(), "GET", `/repos/${REPO}/pulls?state=open`))
				.find((p) => p.user.type === "Bot" && p.created_at >= since));
		if (bot) {
			const review = await api(user(), "POST", `/repos/${REPO}/pulls/${bot.number}/reviews`, { event: "APPROVE" });
			log("approve a bot's pull request", written(review.status, review.data));
		}

		// Merging with no clearance says whether the token carries the maintainer's ruleset bypass.
		const uncleared = await pull(user(), `uncleared-${Date.now()}.txt`);
		await until("referral", () => state(uncleared.head.sha, "lydite/referral", "pending"));
		await merge("merge with an unmet required check", uncleared.number);

		const release = await pull(user(), "release.yaml");
		const head = release.head.sha;
		await until("referral", () => state(head, "lydite/referral", "pending"));
		await must(user(), "POST", `/repos/${REPO}/issues/${release.number}/comments`, { body: "/lydite clear" });
		await until("release clearance", () => state(head, "lydite/referral", "success"));
		await until("release ci-gate", () => state(head, "ci-gate", "success"));
		const sha = await merge("merge release pull request", release.number);
		if (!sha) return;
		const run = await until("release workflow on main", async () =>
			(await must(user(), "GET", `/repos/${REPO}/actions/runs?head_sha=${sha}&event=push`))
				.workflow_runs.find((r) => r.name === "release"));
		if (run) log("release workflow started", { event: run.event, triggering_actor: actor(run.triggering_actor) });
	},

	async narrow() {
		const target = (entity) => ({
			access_token: user(), target: owner, repositories: [repoName], permissions: entity,
		});
		const scoped = await api("app", "POST", `/applications/${CLIENT_ID}/token/scoped`, target({ issues: "write" }));
		log("scoped token", { status: scoped.status, message: scoped.data.message, expires_at: scoped.data.expires_at });
		if (!scoped.data.token) fail("no scoped token was issued");
		save({ scoped_token: scoped.data.token });
		const issue = await api(scoped.data.token, "POST", `/repos/${REPO}/issues`, { title: "scoped", body: "scoped" });
		log("scoped: issue in the named repository", written(issue.status, issue.data));
		const other = await api(scoped.data.token, "POST", `/repos/${OTHER_REPO}/issues`, { title: "scoped" });
		log("scoped: issue in another repository (expect refusal)", written(other.status, other.data));
		// Anyone can open an issue on a public repository; creating a label needs access to it.
		for (const [what, repo] of [["named", REPO], ["another (expect refusal)", OTHER_REPO]]) {
			const label = await api(scoped.data.token, "POST", `/repos/${repo}/labels`, { name: `spike-${Date.now()}`, color: "ededed" });
			log(`scoped: label in ${what} repository`, { status: label.status, message: label.data.message });
		}
		const ref = await api(scoped.data.token, "GET", `/repos/${REPO}/git/ref/heads/main`);
		const branch = await api(scoped.data.token, "POST", `/repos/${REPO}/git/refs`, {
			ref: `refs/heads/scoped-${Date.now()}`, sha: ref.data.object?.sha,
		});
		log("scoped: create a branch without contents (expect refusal)", { status: branch.status, message: branch.data.message });
	},

	// Renews the token. Run `narrow` first, so the narrowed token's fate is recorded too.
	async lifetime() {
		const before = saved();
		const response = await fetch("https://github.com/login/oauth/access_token", {
			method: "POST",
			headers: { accept: "application/json", "content-type": "application/json" },
			body: JSON.stringify({ client_id: CLIENT_ID, grant_type: "refresh_token", refresh_token: before.refresh_token }),
		});
		const next = await response.json();
		log("refresh without the client secret", { error: next.error, expires_in: next.expires_in });
		if (!next.access_token) return;
		save(next);
		log("old token after refresh", (await api(before.access_token, "GET", "/user")).status);
		log("new token", (await api(next.access_token, "GET", "/user")).status);
		if (before.scoped_token) {
			const write = await api(before.scoped_token, "POST", `/repos/${REPO}/issues`, { title: "after refresh" });
			log("scoped token writing after refresh", write.status);
		}
	},

	// Ends the connection by deleting the grant, then tries every token it had.
	async disconnect() {
		await steps.narrow();
		const tokens = saved();
		const gone = await api("app", "DELETE", `/applications/${CLIENT_ID}/grant`, { access_token: tokens.access_token });
		log("delete grant", gone.status);
		// A public repository answers an anonymous read, so only a write and /user prove a token is dead.
		log("user token after", (await api(tokens.access_token, "GET", "/user")).status);
		const write = await api(tokens.scoped_token, "POST", `/repos/${REPO}/issues`, { title: "after disconnect" });
		log("scoped token writing after", write.status);
	},
};

await (steps[process.argv[2]] ?? (() => fail(`steps: ${Object.keys(steps).join(" ")}`)))();
