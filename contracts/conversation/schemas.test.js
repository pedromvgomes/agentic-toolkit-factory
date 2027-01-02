import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {test} from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const schemas = {server: read('server.schema.json'), app: read('app.schema.json')};
const ajv = new Ajv2020({strict: true});
ajv.addFormat('date-time', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/);
const validators = Object.fromEntries(
  Object.entries(schemas).map(([sender, schema]) => [sender, ajv.compile(schema)]),
);

const examples = readdirSync(new URL('examples/', import.meta.url)).map((file) => {
  const sender = /\.(server|app)\.json$/.exec(file)?.[1];
  assert.ok(sender, `${file} ends in neither .server.json nor .app.json`);
  return {file, sender, message: read(`examples/${file}`)};
});
const sent = (sender, type) =>
  examples.filter((e) => e.sender === sender && e.message.type === type).map((e) => e.message);

test('each example fits the schema its name says', () => {
  for (const {file, sender, message} of examples) {
    assert.ok(validators[sender](message), `${file}: ${ajv.errorsText(validators[sender].errors)}`);
  }
});

test('each type, question kind, answer form and refusal code has an example', () => {
  for (const [sender, schema] of Object.entries(schemas)) {
    for (const {$ref} of schema.oneOf) {
      const type = schema.$defs[$ref.split('/').pop()].properties.type.const;
      assert.ok(sent(sender, type).length, `no ${type} from ${sender}`);
    }
  }
  const {$defs} = schemas.server;
  for (const {$ref} of $defs.question.oneOf) {
    const kind = $defs[$ref.split('/').pop()].properties.kind.const;
    assert.ok(sent('server', 'question').some((m) => m.question.kind === kind), `no ${kind} question`);
  }
  const answers = [
    ['app', sent('app', 'answer'), schemas.app.$defs.answer],
    ['server', sent('server', 'settled'), $defs.keptAnswer],
  ];
  for (const [sender, messages, answer] of answers) {
    for (const {required} of answer.oneOf) {
      assert.ok(messages.some((m) => m.answer && required[0] in m.answer), `no ${required[0]} answer from ${sender}`);
    }
  }
  for (const code of $defs.refusedMessage.properties.code.enum) {
    assert.ok(sent('server', 'refused').some((m) => m.code === code), `no ${code} refusal`);
  }
});

function refused(sender, message, change) {
  const changed = structuredClone(message);
  change(changed);
  assert.ok(!validators[sender](changed), `accepted: ${JSON.stringify(changed)}`);
}

// The path of every object in a value, the value itself included.
function objects(value, path = []) {
  if (value === null || typeof value !== 'object') return [];
  const inner = Object.entries(value).flatMap(([key, child]) => objects(child, [...path, key]));
  return Array.isArray(value) ? inner : [path, ...inner];
}

test('an unknown type is refused', () => {
  for (const {sender, message} of examples) {
    refused(sender, message, (m) => (m.type = 'unknown'));
  }
});

test('an unknown field is refused in every object', () => {
  for (const {sender, message} of examples) {
    for (const path of objects(message)) {
      refused(sender, message, (m) => (path.reduce((object, key) => object[key], m).unknown = 'x'));
    }
  }
});

test('an approval with notes is refused', () => {
  const approval = sent('app', 'answer').find((m) => m.answer.approved);
  refused('app', approval, (m) => (m.answer.notes = 'x'));
});

test('a file without its media type is refused', () => {
  refused('server', sent('server', 'file')[0], (m) => delete m.mediaType);
});
