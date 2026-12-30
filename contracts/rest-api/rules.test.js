import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('the check refuses a document that breaks each rule', () => {
  const lint = spawnSync('redocly', ['lint', 'rules.test.yaml', '--format=json'], { encoding: 'utf8' });

  assert.equal(lint.status, 1, lint.stderr);
  const found = JSON.parse(lint.stdout).problems.map((p) => `${p.ruleId} ${p.location[0].pointer}`);
  const at = '#/paths/~1api~1v1~1things/get/responses';
  const parameters = '#/paths/~1api~1v1~1things/get/parameters';
  const post = '#/paths/~1api~1v1~1things/post';
  const body = `${post}/requestBody/content/application~1json/schema`;
  assert.deepEqual(found.sort(), [
    `contract/answer-has-example ${at}/200/content/application~1json`,
    `contract/answer-has-example ${at}/201/content/application~1json`,
    `contract/answer-has-example ${at}/401`,
    `contract/answer-has-example ${at}/500`,
    `contract/answer-has-example ${at}/default`,
    `contract/error-code-has-example ${at}/400/content/application~1problem+json`,
    `contract/error-code-has-example ${at}/403/content/application~1problem+json`,
    `contract/objects-are-closed ${at}/200/content/application~1json/schema`,
    ...[0, 1, 2, 3].map((i) => `contract/patterns-are-portable ${parameters}/${i}/schema/pattern`),
    `contract/requests-are-bounded #/components/schemas/Unbounded`,
    ...[0, 1, 2, 3].map((i) => `contract/requests-are-bounded ${post}/parameters/${i}/schema`),
    `contract/requests-are-bounded ${body}/properties/matched`,
    `no-invalid-media-type-examples ${at}/404/content/application~1problem+json/examples/missing/value/extra`,
  ]);
});
