// Asks Claude Code, signed in with nothing but CLAUDE_CODE_OAUTH_TOKEN, for the plan's limits and
// the account's email. The output carries no token, email or organisation name.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';

const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
if (!token) throw new Error('set CLAUDE_CODE_OAUTH_TOKEN');

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const SAFE = ['loggedIn', 'authMethod', 'apiProvider', 'subscriptionType', 'tokenSource', 'apiKeySource'];
const redact = (s) => s.replaceAll(token, '<token>').replace(EMAIL, '<email>');
const shape = (o) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, SAFE.includes(k) || v === null ? v : '<present>']));
const show = (title, value) => console.log(`\n## ${title}\n${redact(JSON.stringify(value, null, 2))}`);

const claude = execFileSync('which', ['claude'], { encoding: 'utf8' }).trim();
// An empty home and config directory keep the machine's own sign-in out of every answer.
const home = mkdtempSync(join(tmpdir(), 'probe-'));
const bare = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: home };
const env = { ...bare, CLAUDE_CODE_OAUTH_TOKEN: token };
const run = (args, e = env) => spawnSync(claude, args, { env: e, cwd: home, encoding: 'utf8', timeout: 120_000 });
const json = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
};

try {
  show('version', run(['--version']).stdout.trim());

  // `auth status` accepts any string, so only a model reply proves the token arrived whole.
  const reply = run(['-p', '--model', 'haiku', '--output-format', 'stream-json', '--verbose', 'Reply with: ok']);
  const replied = reply.stdout.split('\n').map(json).filter(Boolean);
  const result = replied.find((m) => m.type === 'result');
  show('token check', {
    valid: reply.status === 0 && result?.is_error === false,
    result: result?.result ?? reply.stderr,
    rate_limit_events: replied.filter((m) => m.type === 'rate_limit_event').map((m) => m.rate_limit_info),
  });

  for (const [title, e] of [['auth status without the token', bare], ['auth status', env]]) {
    const r = run(['auth', 'status', '--json'], e);
    const parsed = json(r.stdout);
    show(title, { exit: r.status, ...(parsed ? shape(parsed) : { stderr: r.stderr }) });
  }

  const usage = run(['-p', '--output-format', 'stream-json', '--verbose', '/usage']);
  const messages = usage.stdout.split('\n').map(json).filter(Boolean);
  show('/usage', {
    exit: usage.status,
    types: messages.map((m) => [m.type, m.subtype].filter(Boolean).join('/')),
    usage_report: messages.find((m) => m.usage_report)?.usage_report ?? null,
    result: messages.find((m) => m.type === 'result')?.result ?? null,
    stderr: usage.stderr,
    email_in_output: new RegExp(EMAIL.source).test(usage.stdout),
  });

  const abort = new AbortController();
  const idle = (async function* () {
    await new Promise((resolve) => abort.signal.addEventListener('abort', resolve));
  })();
  const session = query({
    prompt: idle,
    options: { env, cwd: home, pathToClaudeCodeExecutable: claude, abortController: abort },
  });
  try {
    show('Agent SDK accountInfo()', shape(await session.accountInfo()));
  } catch (err) {
    show('Agent SDK accountInfo() failed', String(err));
  } finally {
    abort.abort();
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
