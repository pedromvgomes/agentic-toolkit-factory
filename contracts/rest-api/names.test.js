import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const common = readFileSync('common.yaml', 'utf8');

test('a repository name is never a dot segment', () => {
  for (const [declaration, prefix] of [
    [/^  Name:$[\s\S]*?^ +pattern: (.+)$/m, ''],
    [/^  RepositoryName:$[\s\S]*?^ +pattern: (.+)$/m, 'pedromvgomes/'],
  ]) {
    const pattern = new RegExp(common.match(declaration)[1], 'u');
    for (const name of ['.', '..']) assert.doesNotMatch(prefix + name, pattern);
    for (const name of ['agentic-toolkit', '.github', '...']) assert.match(prefix + name, pattern);
  }
});
