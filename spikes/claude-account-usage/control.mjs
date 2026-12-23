// The control for probe.mjs: asks the same of the machine's own sign-in, to show that limits and an
// email are reported where a sign-in exposes them. It prints only which of them are present.
import { execFileSync, spawnSync } from 'node:child_process';
import { query } from '@anthropic-ai/claude-agent-sdk';

const claude = execFileSync('which', ['claude'], { encoding: 'utf8' }).trim();
const env = { ...process.env };
delete env.CLAUDE_CODE_OAUTH_TOKEN;
delete env.ANTHROPIC_API_KEY;

const usage = spawnSync(claude, ['-p', '--output-format', 'stream-json', '--verbose', '/usage'], {
  env,
  encoding: 'utf8',
  timeout: 120_000,
});
const report = usage.stdout
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .find((m) => m.usage_report)?.usage_report;
console.log('usage_report present:', Boolean(report));
console.log('limit kinds:', report?.rate_limits?.limits?.map((l) => l.kind) ?? null);

const abort = new AbortController();
const idle = (async function* () {
  await new Promise((resolve) => abort.signal.addEventListener('abort', resolve));
})();
const session = query({ prompt: idle, options: { env, pathToClaudeCodeExecutable: claude, abortController: abort } });
try {
  const info = await session.accountInfo();
  console.log('account fields:', Object.keys(info).join(', '));
  console.log('email present:', Boolean(info.email));
} finally {
  abort.abort();
}
