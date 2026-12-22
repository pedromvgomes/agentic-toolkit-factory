import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const common = readFileSync('common.yaml', 'utf8');
const patternOf = (component) =>
  new RegExp(common.match(new RegExp(`^  ${component}:$[\\s\\S]*?^ +pattern: (.+)$`, 'm'))[1], 'u');

test('a repository name is never a dot segment', () => {
  for (const [component, prefix] of [['Name', ''], ['RepositoryName', 'pedromvgomes/']]) {
    const pattern = patternOf(component);
    for (const name of ['.', '..']) assert.doesNotMatch(prefix + name, pattern);
    for (const name of ['agentic-toolkit', '.github', '...']) assert.match(prefix + name, pattern);
  }
});
