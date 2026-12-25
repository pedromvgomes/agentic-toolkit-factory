import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {test} from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const schemas = {ask: read('ask.schema.json'), finish: read('finish.schema.json')};
// strictRequired is off: `then` and `else` require properties that the schema's top level declares.
const ajv = new Ajv2020({strict: true, strictRequired: false});
const validators = Object.fromEntries(
  Object.entries(schemas).map(([tool, schema]) => [tool, ajv.compile(schema)]),
);

const files = readdirSync(new URL('examples/', import.meta.url));
const examples = Object.fromEntries(files.map((file) => [file, read(`examples/${file}`)]));

test('each tool has an example and each example fits the schema its name says', () => {
  const tools = new Set();
  for (const [file, example] of Object.entries(examples)) {
    const tool = /\.(ask|finish)\.json$/.exec(file)?.[1];
    assert.ok(tool, `${file} ends in neither .ask.json nor .finish.json`);
    tools.add(tool);
    assert.ok(validators[tool](example), `${file}: ${ajv.errorsText(validators[tool].errors)}`);
  }
  assert.deepEqual([...tools].sort(), Object.keys(schemas).sort());
});

test('no schema combines subschemas at the top level', () => {
  for (const [tool, schema] of Object.entries(schemas)) {
    for (const keyword of ['allOf', 'anyOf', 'oneOf']) {
      assert.ok(!(keyword in schema), `${tool} has ${keyword}`);
    }
  }
});

const asks = {
  question: examples['1-question.ask.json'],
  plan: examples['2-plan.ask.json'],
  mock: examples['plan-start-mock.ask.json'],
};

function refused(tool, example, change) {
  const input = structuredClone(example);
  change(input);
  assert.ok(!validators[tool](input), `accepted: ${JSON.stringify(input)}`);
}

test('a question without options is refused', () => {
  refused('ask', asks.question, (input) => delete input.question.options);
});

test('a kind without its object is refused', () => {
  for (const [kind, example] of Object.entries(asks)) {
    refused('ask', example, (input) => delete input[kind]);
  }
});

test('a kind with a second object is refused', () => {
  for (const [kind, example] of Object.entries(asks)) {
    for (const [other, donor] of Object.entries(asks)) {
      if (other !== kind) refused('ask', example, (input) => (input[other] = donor[other]));
    }
  }
});

test('a missing progress is refused', () => {
  refused('ask', asks.question, (input) => delete input.progress);
});

test('an unknown field is refused', () => {
  const objects = [
    (input) => input,
    (input) => input.progress,
    (input) => input.progress.settled[0],
    (input) => input.question,
    (input) => input.question.options[0],
  ];
  for (const object of objects) {
    refused('ask', asks.question, (input) => (object(input).unknown = 'x'));
  }
  refused('ask', asks.plan, (input) => (input.plan.unknown = 'x'));
  refused('ask', asks.mock, (input) => (input.mock.unknown = 'x'));
  refused('finish', examples['4-report.finish.json'], (input) => (input.unknown = 'x'));
});
