'use strict';
const { PLACEHOLDER, uniq, write } = require('./util');
const { strings } = require('./java');
const { trace } = require('./trace');
const { mask } = require('./project');
const { oldTests } = require('./old-tests');
const { tableOrder, table, tableState, routineState, routineTables, required } = require('./seed');
const { returnType, parameters, shape, unfinished } = require('./shape');
const { design } = require('./design');

const clone = (v) => JSON.parse(JSON.stringify(v));

// Collects everything that is known about an endpoint from the code, the schemas and the old tests.
function analyse(pr, endpoint, only) {
  const t = trace(pr.java, endpoint.method);
  const via = {};
  for (const r of t.routines) for (const x of routineTables(pr, r)) (via[x] ||= []).push(r);
  const tables = uniq([...t.tables, ...Object.keys(via)]);
  const definitions = tables.map((n) => pr.init.table(n) || pr.db.table(n)).filter(Boolean);
  const types = new Map();
  const params = parameters(endpoint.signature || endpoint.method);
  const body = params.find((p) => p.annotations.some((a) => /@RequestBody\b/.test(a)));
  const returns = returnType(endpoint.signature || endpoint.method);
  const typeShape = (type) => (type ? shape(pr.java, type, {}, [], types) : PLACEHOLDER);
  const request = typeShape(body && body.type);
  const response = typeShape(returns);
  const stubs = t.downstream.map((d) => (d.m ? typeShape(returnType(d.m)) : PLACEHOLDER) ?? {});
  return {
    endpoint,
    trace: t,
    via,
    tables,
    definitions,
    seeded: definitions.map((x) => x.name).filter((n) => via[n] || !t.writeOnly.includes(n)),
    params,
    returns,
    types,
    shapes: { request, response, stubs },
    old: oldTests(pr, endpoint, only),
    design: design(pr.java, endpoint, t),
    open: unfinished(t.methods),
  };
}

function dependencies(pr, a) {
  const note = (n) =>
    [
      a.via[n] && `via ${a.via[n].join(', ')}`,
      a.trace.written.includes(n) && 'the service writes rows here: they need cleanup',
    ]
      .filter(Boolean)
      .join('; ');
  const linked = 'linked entity, seed only if the response needs it';
  return [
    ...a.tables.map((n) => ['table', n, tableState(pr, n), note(n)]),
    ...a.trace.related.map((n) => ['related table', n, tableState(pr, n), linked]),
    ...a.trace.routines.map((n) => ['routine', n, routineState(pr, n), '']),
    ...a.trace.downstream.map((d) => ['downstream', `${d.method} ${d.path}`, '', d.client]),
    ...a.trace.cache.map((c) => ['cache', c, '', '']),
    ...a.trace.messaging.map((c) => ['messaging', c, '', '']),
  ];
}

function describeTable(t) {
  const must = required(t);
  const more = t.columns.filter((c) => !must.includes(c));
  const column = (c) => `${c.name} ${c.type}${t.pk.includes(c.name) ? ' PK' : ''}`;
  const parents = uniq(t.fks.map((f) => `${f.columns.join('+')} -> ${f.table}`));
  return [
    `- ${t.name}: ${must.map(column).join(', ') || 'no required column'}`,
    parents.length && `parent: ${parents.join(', ')}`,
    more.length && `optional: ${more.map(column).join(', ')}`,
  ]
    .filter(Boolean)
    .join(' | ');
}

function describeOldTests(pr, old) {
  if (!old.length)
    return [
      `No old test calls this path. work/old-tests.md lists the tests without an endpoint. Name them with --old, or take the cases from the specification.`,
      '',
    ];
  const out = [];
  const helpers = new Set();
  let n = 0;
  for (const o of old) {
    out.push(`### ${o.key} (${pr.rel(o.file)}:${o.line})`, '', `Found by: ${o.how}`, '', 'Assertions:');
    for (const a of o.asserts)
      out.push(`- A${++n} [${a.kind === 'other' ? 'NOTE NEEDED' : 'auto'}] ${a.text}`);
    if (!o.asserts.length) out.push('- none found');
    out.push('', '```java', mask(o.methods[0].raw), '```', '');
    o.methods.slice(1).forEach((h) => helpers.add(h));
  }
  if (helpers.size)
    out.push('### Helper methods', '', '```java', ...[...helpers].map((h) => mask(h.raw)), '```', '');
  out.push(...describeLibraries(pr, old));
  const data = /\.(json|csv|xml|sql|txt|ya?ml)$/i;
  const files = uniq(
    old.flatMap((o) => o.methods.flatMap((m) => strings(m.body)).filter((s) => data.test(s))),
  );
  if (files.length) out.push(`Files named in the old tests: ${files.join(', ')}`, '');
  return out;
}

// Code of the libraries behind the old tests. A matcher there may compare more than its name says.
const SHOWN = 160;
function describeLibraries(pr, old) {
  const direct = uniq(old.flatMap((o) => o.library.direct));
  const more = uniq(old.flatMap((o) => o.library.more)).filter((n) => !direct.includes(n));
  const lost = uniq(old.flatMap((o) => o.library.lost));
  const out = [];
  if (direct.length || more.length) {
    out.push('### Code in libraries', '');
    out.push(
      'The old tests use these classes. A question, task or matcher may check several values: count each one as a part of its assertion.',
      '',
    );
    const files = [];
    for (const name of [...direct, ...more]) {
      const s = pr.reach.library.show(name);
      if (!s || files.some((f) => f.name === s.name)) continue;
      const file = pr.k(`work/library/${s.name.split('.').pop()}.${s.java ? 'java' : 'txt'}`);
      const text = mask(s.text);
      write(file, text);
      files.push({ name: s.name, file });
      const lines = text.trimEnd().split('\n');
      if (!direct.includes(name)) continue;
      out.push(
        `#### ${s.name}${s.java ? '' : ' (compiled: texts, fields and calls in the order of the code)'}`,
        '',
        s.java ? '```java' : '```text',
        ...lines.slice(0, SHOWN),
        ...(lines.length > SHOWN ? [`... ${lines.length - SHOWN} more lines in ${pr.rel(file)}`] : []),
        '```',
        '',
      );
    }
    const others = files.filter((f) => !direct.includes(f.name));
    if (others.length) out.push(`Behind them: ${others.map((f) => pr.rel(f.file)).join(', ')}`, '');
  }
  if (lost.length)
    out.push(
      `WARNING These classes come from a library that testferry cannot find: ${lost.join(', ')}. What they check is unknown. Add the path of the jar to "libraries" in ${pr.conf}.`,
      '',
    );
  return out;
}

function describeConditions({ conditions, warnings }) {
  if (!conditions.length && !warnings.length) return [];
  const line = (c) =>
    `- ${c.id} (${[c.valid ? 'valid' : 'invalid', c.status].filter(Boolean).join(', ')})${c.when ? ` ${c.when}` : ''}`;
  return [
    '',
    '## Test conditions',
    '',
    'EP equivalence partitioning, BVA boundary value analysis, BR branch, EG error guessing.',
    'List the ids that a case checks in its "covers".',
    '',
    ...conditions.slice(0, 60).map(line),
    ...(conditions.length > 60 ? [`- and ${conditions.length - 60} more, see the report`] : []),
    ...warnings.map((w) => `\nWARNING ${w}`),
  ];
}

// The work packet: all that the agent has to read to fill the case file.
function packet(pr, name, a, changed) {
  const e = a.endpoint;
  const deps = dependencies(pr, a);
  const parameter = (p) => `${p.annotations.join(' ')} ${p.type} ${p.name}`.trim();
  const out = [
    `# ${name}: ${e.verb} ${e.path}`,
    '',
    `Handler: ${e.method.type.name}#${e.method.name}, ${pr.rel(e.method.type.file)}:${e.method.line}`,
    `Fill: ${pr.rel(pr.caseFile(name))}`,
    '',
    '## Dependencies',
    '',
    deps.length ? table(['Type', 'Name', 'State', 'Note'], deps) : 'none found',
    '',
    '## Tables',
    '',
    ...a.definitions.map(describeTable),
    '',
    '## Request and response',
    '',
    `Parameters: ${a.params.map(parameter).join('; ') || 'none'}`,
    `Returns: ${a.returns || 'void'}`,
    ...(pr.api.context
      ? [`Context path of the service: ${pr.api.context}. Check whether the base URL of the tests has it.`]
      : []),
    ...[...a.types].map(([type, fields]) => `- ${type}: ${fields}`),
    ...describeConditions(a.design),
  ];
  if (a.open.length)
    out.push(
      '',
      `Maybe unfinished: ${a.open.join(', ')}. An old comment is harmless. If the endpoint has a test that passes, go on. Otherwise ask the user whether it is ready.`,
    );
  if (changed.length) out.push('', '## Changed since the last prep', '', ...changed.map((d) => `- ${d}`), '');
  if (changed.length) out.push('Check every case against these changes.');
  out.push('', '## Old tests', '', ...describeOldTests(pr, a.old));
  out.push('## Code path', '', 'Open these lines only when the sections before are not enough.', '');
  out.push(...a.trace.flow.map((f) => `- ${f.name} ${pr.rel(f.file)}:${f.line}-${f.end}`), '');
  return { text: out.join('\n'), deps };
}

// "Kafka topic ${topics.created}, sent in X#y" -> "order-created"
const messageTarget = (pr, text) =>
  pr.java.text(text.replace(/^(Kafka topic|RabbitMQ)\s*/, '').replace(/,\s*sent in .*$/, '')).trim();
// The first version of a case file. Every value that a person or an agent has to decide is "?".
function skeleton(pr, name, a, firstId) {
  const e = a.endpoint;
  const open = (columns) => Object.fromEntries(columns.map((c) => [c.name, PLACEHOLDER]));
  const seed = tableOrder(pr.init, a.seeded).map((n) => ({
    table: n,
    row: open(required(pr.init.table(n) || pr.db.table(n))),
  }));
  const newCase = (o, i) => {
    const codes = o ? o.asserts.filter((x) => x.kind === 'code' && x.value !== undefined) : [];
    const fields = Object.fromEntries(
      (o ? o.asserts : []).filter((x) => x.kind === 'field').map((x) => [x.path, x.value]),
    );
    const request = { path: e.path.includes('{') ? PLACEHOLDER : e.path, headers: {} };
    if (!/GET|DELETE/.test(e.verb)) request.body = o ? PLACEHOLDER : clone(a.shapes.request);
    const response = a.shapes.response === null ? '' : clone(a.shapes.response);
    const expected = {
      from: o ? 'old test' : PLACEHOLDER,
      code: codes.length ? codes[0].value : PLACEHOLDER,
      body: o ? PLACEHOLDER : response,
    };
    if (Object.keys(fields).length) expected.fields = fields;
    return {
      id: String(firstId + i),
      name: o ? o.key.split('#')[1] : PLACEHOLDER,
      oldTest: o ? o.key : null,
      covers: [],
      request,
      expected,
      seed: clone(seed),
      stubs: a.trace.downstream.map((d, k) => ({
        name: d.client.split('#')[1],
        method: d.method,
        path: d.path,
        status: 200,
        body: clone(a.shapes.stubs[k]),
      })),
      // Only when the templates check them. Otherwise an expected message would be a false promise.
      ...(a.trace.messaging.length &&
        pr.checksMessages && {
          messages: a.trace.messaging.map((m) => ({ to: messageTarget(pr, m), body: PLACEHOLDER })),
        }),
    };
  };
  return {
    name,
    endpoint: `${e.verb} ${e.path}`,
    handler: `${e.method.type.name}#${e.method.name}`,
    oldTests: a.old.map((o) => o.key),
    notes: {},
    skipped: {},
    cleanup: [],
    shared: { seed: [] },
    cases: a.old.length ? a.old.map(newCase) : [newCase(null, 0)],
  };
}

module.exports = { analyse, packet, skeleton };
