// Rules the recommended set does not cover. They read the bundled document, where
// every $ref points inside it.

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

const ARRAY_KEYWORDS = ['items', 'prefixItems', 'contains', 'uniqueItems', 'unevaluatedItems'];
const SUBSCHEMAS = [
  ...['allOf', 'anyOf', 'oneOf', 'if', 'then', 'else', 'prefixItems', 'items', 'contains'],
  ...['unevaluatedItems', 'additionalProperties', 'propertyNames', 'unevaluatedProperties'],
];

const escape = (key) => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const unescape = (key) => key.replaceAll('~1', '/').replaceAll('~0', '~');

// Follows a chain of $refs, keeping the pointer of the node it ends at.
function deref(root, node, pointer) {
  while (node?.$ref) {
    pointer = node.$ref.slice(1);
    node = pointer.slice(1).split('/').reduce((at, key) => at?.[unescape(key)], root);
  }
  return [node, pointer];
}

// Every media type of every response and, with requestBodies, of every request.
function* mediaTypes(root, { requestBodies = false } = {}) {
  const seen = new Set();
  function* content(holder, pointer, status) {
    const [node, at] = deref(root, holder, pointer);
    if (!node || seen.has(node)) return;
    seen.add(node);
    for (const [type, media] of Object.entries(node.content ?? {})) {
      yield { type, media, status, pointer: `${at}/content/${escape(type)}` };
    }
  }

  // Routes come first, so a shared response is seen with the status a route gives it.
  for (const [path, item] of Object.entries(root.paths ?? {})) {
    const [pathItem, at] = deref(root, item, `/paths/${escape(path)}`);
    for (const method of METHODS) {
      const operation = pathItem?.[method];
      if (!operation) continue;
      for (const [status, response] of Object.entries(operation.responses ?? {})) {
        yield* content(response, `${at}/${method}/responses/${status}`, status);
      }
      if (requestBodies && operation.requestBody) {
        yield* content(operation.requestBody, `${at}/${method}/requestBody`);
      }
    }
  }
  for (const [name, response] of Object.entries(root.components?.responses ?? {})) {
    yield* content(response, `/components/responses/${name}`);
  }
  if (requestBodies) {
    for (const [name, body] of Object.entries(root.components?.requestBodies ?? {})) {
      yield* content(body, `/components/requestBodies/${name}`);
    }
  }
}

const rule = (check) => () => ({
  Root: {
    leave(root, ctx) {
      check(root, (message, pointer) =>
        ctx.report({ message, location: ctx.location.key().child(pointer.slice(1).split('/').map(unescape)) }),
      );
    },
  },
});

const answerHasExample = rule((root, report) => {
  for (const { media, pointer } of mediaTypes(root)) {
    if (!media.schema) report('An answer needs a schema.', pointer);
    const examples = Object.values(media.examples ?? {}).map((e) => deref(root, e, '')[0]);
    if (media.example === undefined && !examples.some((e) => e?.value !== undefined)) {
      report('An answer needs an example.', pointer);
    }
  }
  for (const [path, item] of Object.entries(root.paths ?? {})) {
    const [pathItem, at] = deref(root, item, `/paths/${escape(path)}`);
    for (const method of METHODS) {
      for (const [status, response] of Object.entries(pathItem?.[method]?.responses ?? {})) {
        const isError = /^[45]|^default$/.test(status);
        if (isError && !deref(root, response, '')[0]?.content?.['application/problem+json']) {
          report('An error answers application/problem+json.', `${at}/${method}/responses/${status}`);
        }
      }
    }
  }
});

// The values a schema allows for `code`, looking through $ref, allOf, oneOf and anyOf.
function codes(root, schema) {
  const [node] = deref(root, schema, '');
  if (!node) return [];
  const code = deref(root, node.properties?.code, '')[0];
  const own = code?.enum ?? (code?.const === undefined ? [] : [code.const]);
  const parts = [...(node.allOf ?? []), ...(node.oneOf ?? []), ...(node.anyOf ?? [])];
  return [...own, ...parts.flatMap((part) => codes(root, part))];
}

const errorCodeHasExample = rule((root, report) => {
  for (const { type, media, pointer } of mediaTypes(root)) {
    if (type !== 'application/problem+json') continue;
    const listed = codes(root, media.schema);
    if (listed.length === 0) report('An error response lists the codes it can answer.', pointer);
    const shown = new Set(
      [media.example, ...Object.values(media.examples ?? {}).map((e) => deref(root, e, '')[0]?.value)]
        .map((value) => value?.code),
    );
    for (const code of listed) {
      if (!shown.has(code)) report(`The error code "${code}" needs an example.`, pointer);
    }
  }
});

function isObject(root, schema) {
  const [node] = deref(root, schema, '');
  return Boolean(
    node &&
      ([node.type].flat().includes('object') ||
        node.properties ||
        node.allOf?.some((part) => isObject(root, part))),
  );
}

const objectsAreClosed = rule((root, report) => {
  const seen = new Set();
  // `composed` marks a part of a composition: the schema that composes it closes it.
  function walk(schema, pointer, composed) {
    const [node, at] = deref(root, schema, pointer);
    if (!node || typeof node !== 'object' || seen.has(`${composed} ${at}`)) return;
    seen.add(`${composed} ${at}`);

    const closed = node.additionalProperties === false || node.unevaluatedProperties === false;
    if (!composed && !closed && isObject(root, node)) {
      report('An object schema refuses additional properties.', at);
    }

    for (const [name, child] of Object.entries(node.properties ?? {})) {
      walk(child, `${at}/properties/${escape(name)}`, false);
    }
    for (const [name, child] of Object.entries(node.patternProperties ?? {})) {
      walk(child, `${at}/patternProperties/${escape(name)}`, false);
    }
    for (const key of ['items', 'additionalProperties', 'unevaluatedProperties']) {
      walk(node[key], `${at}/${key}`, false);
    }
    node.prefixItems?.forEach((child, i) => walk(child, `${at}/prefixItems/${i}`, false));
    node.allOf?.forEach((child, i) => walk(child, `${at}/allOf/${i}`, true));
    for (const key of ['oneOf', 'anyOf']) {
      node[key]?.forEach((child, i) => walk(child, `${at}/${key}/${i}`, composed || closed));
    }
    for (const key of ['then', 'else']) walk(node[key], `${at}/${key}`, true);
  }

  for (const { media, pointer } of mediaTypes(root, { requestBodies: true })) {
    walk(media.schema, `${pointer}/schema`, false);
  }
});

// What a schema that judges a caller's input lacks. Only the keywords of the same schema count, as
// in the server's check (`@vipengele/ts-core-httpserver`), so a bound beside a $ref does not count.
function missingBounds(schema) {
  if (schema.enum !== undefined || schema.const !== undefined) return [];
  const types = [schema.type].flat();
  const missing = [];
  if ((types.includes('string') || schema.pattern !== undefined) && schema.maxLength === undefined) {
    missing.push('A string a caller sends needs a maxLength.');
  }
  const array =
    types.includes('array') ||
    (schema.type === undefined && ARRAY_KEYWORDS.some((key) => schema[key] !== undefined));
  if (array && schema.maxItems === undefined && schema.items !== false) {
    missing.push('An array a caller sends needs a maxItems.');
  }
  const names = schema.propertyNames ?? {};
  if (schema.patternProperties && !['maxLength', 'enum', 'const'].some((key) => names[key] !== undefined)) {
    missing.push('patternProperties needs propertyNames with a maxLength.');
  }
  return missing;
}

const requestsAreBounded = rule((root, report) => {
  const seen = new Set();
  function walk(schema, pointer) {
    if (!schema || typeof schema !== 'object' || seen.has(schema)) return;
    seen.add(schema);
    for (const message of missingBounds(schema)) report(message, pointer);

    if (schema.$ref) walk(...deref(root, { $ref: schema.$ref }, pointer));
    for (const key of ['properties', 'patternProperties', 'dependentSchemas']) {
      for (const [name, child] of Object.entries(schema[key] ?? {})) {
        walk(child, `${pointer}/${key}/${escape(name)}`);
      }
    }
    for (const key of SUBSCHEMAS) {
      if (Array.isArray(schema[key])) schema[key].forEach((child, i) => walk(child, `${pointer}/${key}/${i}`));
      else walk(schema[key], `${pointer}/${key}`);
    }
  }

  for (const [path, item] of Object.entries(root.paths ?? {})) {
    const [pathItem, at] = deref(root, item, `/paths/${escape(path)}`);
    for (const method of METHODS) {
      const operation = pathItem?.[method];
      if (!operation) continue;
      for (const [holder, holderAt] of [[pathItem, at], [operation, `${at}/${method}`]]) {
        (holder.parameters ?? []).forEach((parameter, i) => {
          const [node, nodeAt] = deref(root, parameter, `${holderAt}/parameters/${i}`);
          walk(node?.schema, `${nodeAt}/schema`);
        });
      }
      const [body, bodyAt] = deref(root, operation.requestBody, `${at}/${method}/requestBody`);
      for (const [type, media] of Object.entries(body?.content ?? {})) {
        walk(media.schema, `${bodyAt}/content/${escape(type)}/schema`);
      }
    }
  }
});

// Not every side's regex engine has lookahead or lookbehind: RE2, behind Go's regexp, has neither.
// The test reads the pattern's text, so an escaped paren before `?=`, as in `\(?=`, is refused too.
const patternsArePortable = () => ({
  Schema: {
    enter(schema, ctx) {
      if (/\(\?<?[=!]/.test(schema.pattern)) {
        ctx.report({
          message: "A pattern has no lookahead or lookbehind: not every side's regex engine compiles one.",
          location: ctx.location.child('pattern'),
        });
      }
    },
  },
});

export default function contractPlugin() {
  return {
    id: 'contract',
    rules: {
      oas3: {
        'answer-has-example': answerHasExample,
        'error-code-has-example': errorCodeHasExample,
        'objects-are-closed': objectsAreClosed,
        'patterns-are-portable': patternsArePortable,
        'requests-are-bounded': requestsAreBounded,
      },
    },
  };
}
