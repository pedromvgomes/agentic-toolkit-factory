// Acts on GitHub through a GitHub App's user token and records what GitHub says about it.
// Usage: node probe.mjs <phase>. Runs in GitHub Actions of the test repository; see README.md.
import { execFileSync, spawnSync } from 'node:child_process';

const { CLIENT_ID, CLIENT_SECRET, APP_TOKENS, BOT_TOKEN } = process.env;
const REPO = process.env.GITHUB_REPOSITORY;
const [OWNER, NAME] = REPO.split('/');
const MAINTAINER = 'pedromvgomes';
const phase = process.argv[2];
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const mask = (v) => v && console.log(`::add-mask::${v}`);
const results = [];
const record = (name, value) => {
  results.push([name, value]);
  console.log(`${name}: ${JSON.stringify(value)}`);
};

async function call(url, { method = 'GET', token, basic, body } = {}) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'factory-spike', 'x-github-api-version': '2022-11-28' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (basic) headers.authorization = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
  if (body) headers['content-type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 200) }; }
  return { status: res.status, data, headers: res.headers };
}
const api = (token, method, path, body) => call(`https://api.github.com${path}`, { method, token, body });
const repo = (token, method, path, body) => api(token, method, `/repos/${REPO}${path}`, body);
const app = (method, path, body) => call(`https://api.github.com/applications/${CLIENT_ID}${path}`, { method, basic: true, body });
const gql = async (token, query, variables = {}) => (await api(token, 'POST', '/graphql', { query, variables })).data;
const oauth = async (body) => (await call('https://github.com/login/oauth/access_token', { method: 'POST', body })).data;
const must = (what, r) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data?.message)} ${JSON.stringify(r.data?.errors ?? '')}`);
  return r.data;
};
const said = (r) => ({ status: r.status, message: r.data?.message });
const who = (u) => u && `${u.login} (${u.type ?? u.__typename})`;

// --- tokens: kept as an Actions secret of the test repository between runs ---
let tokens = APP_TOKENS ? JSON.parse(Buffer.from(APP_TOKENS, 'base64').toString()) : null;
for (const v of [tokens?.access_token, tokens?.refresh_token]) mask(v);
function keep(t) {
  mask(t.access_token); mask(t.refresh_token);
  tokens = { access_token: t.access_token, refresh_token: t.refresh_token, at: new Date().toISOString(), expires_in: t.expires_in };
  const value = Buffer.from(JSON.stringify(tokens)).toString('base64');
  mask(value);
  execFileSync('gh', ['secret', 'set', 'APP_TOKENS', '--repo', REPO], { input: value, env: { ...process.env, GH_TOKEN: t.access_token }, stdio: ['pipe', 'inherit', 'inherit'] });
}
async function scoped(permissions) {
  const r = await app('POST', '/token/scoped', { access_token: tokens.access_token, target: OWNER, repositories: [NAME], permissions });
  if (r.data?.token) mask(r.data.token);
  return r;
}

// --- building blocks ---
async function branchWith(token, branch, path, content, message) {
  const base = must('main', await repo(token, 'GET', '/git/ref/heads/main')).object.sha;
  must('branch', await repo(token, 'POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: base }));
  const old = await repo(token, 'GET', `/contents/${path}?ref=${branch}`);
  return must('commit', await repo(token, 'PUT', `/contents/${path}`, {
    message, branch, content: Buffer.from(content).toString('base64'), ...(old.status === 200 && { sha: old.data.sha }),
  })).commit;
}
const pull = async (token, head, title) => must('pull request', await repo(token, 'POST', '/pulls', { title, head, base: 'main', body: 'Test.' }));
const status = (sha, context, state) => repo(BOT_TOKEN, 'POST', `/statuses/${sha}`, { context, state, description: 'set by the test' });
async function green(sha) {
  must('ci-gate', await status(sha, 'ci-gate', 'success'));
  must('referral', await status(sha, 'lydite/referral', 'success'));
}
async function mergeState(token, number) {
  await sleep(5);
  const q = `query($o:String!,$n:String!,$p:Int!){repository(owner:$o,name:$n){pullRequest(number:$p){mergeStateStatus reviewDecision viewerCanMergeAsAdmin author{__typename login} mergedBy{__typename login} reviewThreads(first:20){nodes{id isResolved resolvedBy{__typename login}}}}}}`;
  return (await gql(token, q, { o: OWNER, n: NAME, p: number })).data?.repository.pullRequest;
}
const merge = async (token, number) => said(await repo(token, 'PUT', `/pulls/${number}/merge`, { merge_method: 'squash' }));
async function runsOf(sha, wait = 40) {
  await sleep(wait);
  const r = await repo(BOT_TOKEN, 'GET', `/actions/runs?head_sha=${sha}`);
  return r.data.workflow_runs?.map((x) => ({ workflow: x.name, event: x.event, status: x.status, conclusion: x.conclusion, actor: who(x.actor) }));
}
const id = Date.now().toString(36);

async function setBypass(on) {
  const rules = [
    { type: 'deletion' }, { type: 'non_fast_forward' }, { type: 'required_linear_history' },
    { type: 'pull_request', parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: true, required_reviewers: [], require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: true, require_extra_approval_for_unattributed_changes: true, allowed_merge_methods: ['squash'] } },
    { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true, do_not_enforce_on_create: false, required_status_checks: [{ context: 'ci-gate' }, { context: 'lydite/referral' }] } },
  ];
  const me = must('user', await api(tokens.access_token, 'GET', '/user'));
  const body = {
    name: 'gt', target: 'branch', enforcement: 'active', conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } }, rules,
    bypass_actors: on ? [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' }, { actor_id: me.id, actor_type: 'User', bypass_mode: 'always' }] : [],
  };
  const have = must('rulesets', await repo(tokens.access_token, 'GET', '/rulesets')).find((r) => r.name === 'gt');
  return must('ruleset', await repo(tokens.access_token, have ? 'PUT' : 'POST', have ? `/rulesets/${have.id}` : '/rulesets', body)).current_user_can_bypass;
}

// Creates, edits and queues an issue with one token, then reads GitHub's record with another.
async function trustOf(token, name) {
  const made = await repo(token, 'POST', '/issues', { title: `Queued through ${name}`, body: 'First text.' });
  if (made.status >= 300) return record(`${name}: create issue`, said(made));
  const n = made.data.number;
  record(`${name}: edit issue`, said(await repo(token, 'PATCH', `/issues/${n}`, { body: 'Second text.' })));
  await sleep(3);
  record(`${name}: apply agtk:queued`, said(await repo(token, 'POST', `/issues/${n}/labels`, { labels: ['agtk:queued'] })));
  await sleep(2);
  const actor = '{__typename login}';
  const q = `query($o:String!,$n:String!,$i:Int!){repository(owner:$o,name:$n){issue(number:$i){author${actor} editor${actor} userContentEdits(first:10){nodes{editor${actor}}} timelineItems(first:10,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{actor${actor} label{name}}}}}}}`;
  const issue = (await gql(BOT_TOKEN, q, { o: OWNER, n: NAME, i: n })).data.repository.issue;
  record(`${name}: record`, {
    author: who(issue.author), editors: issue.userContentEdits.nodes.map((e) => who(e.editor)),
    queuedBy: issue.timelineItems.nodes.map((e) => who(e.actor)), via: made.data.performed_via_github_app?.slug,
  });
  for (const [reader, t] of [['the App token', tokens.access_token], ['the workflow token', BOT_TOKEN]]) {
    const v = spawnSync('agtk', ['backlog', 'verify', `${REPO}#${n}`], { env: { ...process.env, GH_TOKEN: t, GITHUB_TOKEN: t }, encoding: 'utf8' });
    record(`${name}: agtk backlog verify, read with ${reader}`, { exit: v.status, out: v.stdout.split('\n')[0], err: v.stderr.trim().slice(0, 400) });
  }
}

const phases = {
  // The maintainer enters the printed code at github.com/login/device.
  async login() {
    const d = (await call('https://github.com/login/device/code', { method: 'POST', body: { client_id: CLIENT_ID } })).data;
    if (!d.user_code) throw new Error(`no device code: ${JSON.stringify(d)}`);
    await comment(`Code: \`${d.user_code}\`, valid for ${d.expires_in / 60} minutes.`);
    let wait = d.interval;
    for (const end = Date.now() + d.expires_in * 1000; Date.now() < end;) {
      await sleep(wait);
      const t = await oauth({ client_id: CLIENT_ID, device_code: d.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
      if (t.error === 'slow_down') wait = t.interval;
      if (t.error && !['authorization_pending', 'slow_down'].includes(t.error)) throw new Error(t.error);
      if (!t.access_token) continue;
      mask(t.access_token); mask(t.refresh_token);
      const me = must('user', await api(t.access_token, 'GET', '/user'));
      if (me.login !== MAINTAINER) throw new Error('someone else entered the code; nothing kept');
      keep(t);
      return record('token', { account: who(me), kind: t.access_token.slice(0, 4), expires_in: t.expires_in, refresh_token_expires_in: t.refresh_token_expires_in });
    }
    throw new Error('the code expired');
  },

  async setup() {
    const t = tokens.access_token;
    record('squash only', said(await repo(t, 'PATCH', '', { allow_merge_commit: false, allow_rebase_merge: false, allow_squash_merge: true })));
    record('Actions may open and approve pull requests', said(await repo(t, 'PUT', '/actions/permissions/workflow', { default_workflow_permissions: 'read', can_approve_pull_request_reviews: true })));
    for (const name of ['agtk:queued', 'agtk:backlog-item']) await repo(t, 'POST', '/labels', { name, color: 'e36209' });
    record('ruleset, can the token bypass it', await setBypass(true));
  },

  async trust() {
    await trustOf(tokens.access_token, 'the full token');
    const s = await scoped({ issues: 'write' });
    record('narrow token, issues only', { ...said(s), permissions: s.data?.permissions, expires_at: s.data?.expires_at, repositories: s.data?.installation?.repository_selection });
    if (!s.data?.token) return;
    await trustOf(s.data.token, 'the narrow token');
    record('narrow token: write a file', said(await repo(s.data.token, 'PUT', '/contents/no.txt', { message: 'no', branch: 'main', content: 'bm8=' })));
    record('narrow token: read a private repository it was not given', said(await api(s.data.token, 'GET', `/repos/${MAINTAINER}/agentic-toolkit-scratch`)));
    record('narrow token: asked for more than the App has', said(await scoped({ packages: 'write' })));
  },

  async pulls() {
    const t = tokens.access_token;
    // A pull request of a bot: a thread, an approval, a merge.
    const c = await branchWith(BOT_TOKEN, `bot-${id}`, `bot-${id}.txt`, 'one\n', 'feat: bot change');
    const pr = await pull(BOT_TOKEN, `bot-${id}`, 'feat: a change by a bot');
    must('thread', await repo(BOT_TOKEN, 'POST', `/pulls/${pr.number}/comments`, { body: 'Look at this.', commit_id: c.sha, path: `bot-${id}.txt`, line: 1, side: 'RIGHT' }));
    await green(c.sha);
    let s = await mergeState(t, pr.number);
    record('bot PR, open thread', s);
    await setBypass(false);
    record('merge with an open thread, no bypass', await merge(t, pr.number));
    const res = await gql(t, 'mutation($i:ID!){resolveReviewThread(input:{threadId:$i}){thread{isResolved resolvedBy{__typename login}}}}', { i: s.reviewThreads.nodes[0].id });
    record('resolve the thread', res.errors ?? res.data.resolveReviewThread.thread);
    const a = await repo(t, 'POST', `/pulls/${pr.number}/reviews`, { event: 'APPROVE', body: 'Approved.' });
    record('approve the bot PR', { ...said(a), by: who(a.data.user), state: a.data.state });
    record('bot PR, approved and resolved', await mergeState(t, pr.number));
    record('merge the bot PR', await merge(t, pr.number));
    s = await mergeState(t, pr.number);
    record('merged by', who(s.mergedBy));

    // The maintainer's own pull request: opened, approved, merged through the token.
    const own = await branchWith(t, `own-${id}`, `own-${id}.txt`, 'one\n', 'feat: own change');
    record('commit through the token', { author: who((await repo(t, 'GET', `/commits/${own.sha}`)).data.author), verified: own.verification.verified });
    const p = await pull(t, `own-${id}`, 'feat: a change by the maintainer');
    record('own PR author', who(p.user));
    record('runs started by opening it', await runsOf(own.sha));
    record('approve the own PR', said(await repo(t, 'POST', `/pulls/${p.number}/reviews`, { event: 'APPROVE' })));
    const b = await repo(BOT_TOKEN, 'POST', `/pulls/${p.number}/reviews`, { event: 'APPROVE', body: 'Approved by a bot.' });
    record('a bot approves it', { ...said(b), by: who(b.data.user) });
    await status(own.sha, 'lydite/referral', 'pending');
    record('own PR, referral pending', await mergeState(t, p.number));
    record('merge with a pending check, no bypass', await merge(t, p.number));
    record('bypass on', await setBypass(true));
    record('own PR, referral pending, bypass on', await mergeState(t, p.number));
    record('merge with a pending check, bypass on', await merge(t, p.number));
  },

  // The referral is cleared by the real lydite workflow, on a comment written with the token.
  async clear() {
    const t = tokens.access_token;
    await setBypass(false);
    const c = await branchWith(t, `clear-${id}`, 'add.go', '// Package add is the code the checks run on.\npackage add\n\n// Add returns the sum of a and b.\nfunc Add(a, b int) int { return b + a }\n', 'refactor: swap the operands');
    const pr = await pull(t, `clear-${id}`, 'refactor: swap the operands');
    const read = async () => (await repo(BOT_TOKEN, 'GET', `/commits/${c.sha}/status`)).data.statuses.find((x) => x.context === 'lydite/referral');
    const until = async (done) => { for (let i = 0; i < 60; i++) { const s = await read(); if (s && done(s)) return s; await sleep(15); } return read(); };
    const short = (s) => s && { state: s.state, description: s.description, by: who(s.creator) };
    record('referral', short(await until(() => true)));
    const k = await repo(t, 'POST', `/issues/${pr.number}/comments`, { body: '/lydite clear' });
    record('/lydite clear', { ...said(k), by: who(k.data.user) });
    record('referral after it', short(await until((s) => s.state === 'success')));
    for (let i = 0; i < 40; i++) {
      const s = await mergeState(t, pr.number);
      if (s.mergeStateStatus === 'CLEAN') break;
      await sleep(10);
    }
    record('merge once cleared, no bypass', await merge(t, pr.number));
    await setBypass(true);
  },

  // A release starts its workflow on the merge; a merge by the workflow token is the control.
  async release() {
    const t = tokens.access_token;
    await setBypass(false);
    for (const [name, token] of [['the token', t], ['the workflow token', BOT_TOKEN]]) {
      const branch = `release-${token === t ? 'user' : 'bot'}-${id}`;
      const c = await branchWith(t, branch, '.toleo/release.yaml', `versions: {add: ${branch}}\n`, 'chore(release): add');
      const pr = await pull(t, branch, `chore(release): add, merged by ${name}`);
      record(`${name}: runs on the release PR`, await runsOf(c.sha));
      await green(c.sha);
      const m = await repo(token, 'PUT', `/pulls/${pr.number}/merge`, { merge_method: 'squash' });
      record(`${name}: merge the release PR`, said(m));
      if (m.data?.sha) record(`${name}: runs on main after it`, await runsOf(m.data.sha, 60));
    }
    // A pull request that changes a workflow file, merged without and with that permission.
    const c = await branchWith(t, `wf-${id}`, '.github/workflows/extra.yml', 'name: extra\non: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps: [{run: "true"}]\n', 'ci: add a workflow');
    const pr = await pull(t, `wf-${id}`, 'ci: add a workflow');
    await green(c.sha);
    await mergeState(t, pr.number);
    for (const p of [{ contents: 'write', pull_requests: 'write' }, { contents: 'write', pull_requests: 'write', workflows: 'write' }]) {
      const s = await scoped(p);
      record(`merge a workflow change with ${Object.keys(p).join(', ')}`, s.data?.token ? await merge(s.data.token, pr.number) : said(s));
    }
    await setBypass(true);
  },

  async renew() {
    const alive = async (t) => (await api(t, 'GET', `/repos/${REPO}/collaborators/${MAINTAINER}/permission`)).status;
    const old = { ...tokens };
    const narrow = (await scoped({ issues: 'write' })).data;
    record('token age in minutes', Math.round((Date.now() - Date.parse(old.at)) / 60000));
    record('before: token, narrow token', [await alive(old.access_token), await alive(narrow?.token)]);
    const t = await oauth({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: old.refresh_token });
    if (!t.access_token) return record('renew', t.error);
    keep(t);
    record('renew', { expires_in: t.expires_in, refresh_token_expires_in: t.refresh_token_expires_in });
    record('after: new token, old token, old narrow token', [await alive(t.access_token), await alive(old.access_token), await alive(narrow?.token)]);
    record('the used refresh token again', (await oauth({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: old.refresh_token })).error ?? 'worked');
    const again = await api(tokens.access_token, 'GET', '/user');
    record('the new token after that reuse', again.status);
  },

  // Last: ends the maintainer's grant while the token is in use.
  async end() {
    const narrow = (await scoped({ issues: 'write' })).data.token;
    const made = must('issue', await repo(narrow, 'POST', '/issues', { title: 'Written before the connection ended', body: 'x' }));
    const log = [];
    let stop = false;
    const use = (async () => { while (!stop) { log.push([Date.now(), (await api(tokens.access_token, 'GET', '/user')).status, (await repo(narrow, 'PATCH', `/issues/${made.number}`, { body: `x${log.length}` })).status]); await sleep(0.5); } })();
    await sleep(4);
    const at = Date.now();
    record('end the grant', said(await app('DELETE', '/grant', { access_token: tokens.access_token })));
    await sleep(15);
    stop = true; await use;
    record('in use: ms from the end, token, narrow token', log.map(([w, a, b]) => [w - at, a, b]));
    record('renew after the end', (await oauth({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).error ?? 'worked');
    const later = must('issue', await repo(BOT_TOKEN, 'GET', `/issues/${made.number}`));
    record('author of what it wrote, after the end', who(later.user));
  },
};

async function comment(text) {
  const title = 'Results';
  const have = must('issues', await repo(BOT_TOKEN, 'GET', '/issues?creator=github-actions[bot]&state=open')).find((i) => i.title === title);
  const n = have?.number ?? must('results issue', await repo(BOT_TOKEN, 'POST', '/issues', { title, body: 'What each phase recorded.' })).number;
  must('comment', await repo(BOT_TOKEN, 'POST', `/issues/${n}/comments`, { body: text }));
}

let failure;
try {
  if (!phases[phase]) throw new Error(`no phase ${phase}`);
  await phases[phase]();
} catch (e) { failure = e.stack; console.error(failure); }
await comment(`### ${phase}, ${new Date().toISOString()}\n\n${results.map(([k, v]) => `- ${k}: \`${JSON.stringify(v)}\``).join('\n')}${failure ? `\n\nStopped:\n\`\`\`\n${failure}\n\`\`\`` : ''}`);
process.exit(failure ? 1 : 0);
