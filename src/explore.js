'use strict';
const path = require('path');
const { read, isFile, fail, write } = require('./util');
const { WS } = require('./paths');
const { json } = require('./project');
const { findTests } = require('./old-tests');
const { operations, outside } = require('./api');
const { calledPaths } = require('./pairs');
const { shortPath } = require('./repos');
const { parameters, returnType, listeners } = require('./shape');
const { table, stage } = require('./seed');
const { print, openStep } = require('./next');

// The complete list of the API: what has a case, what has only an old test, and what has nothing.
function rows(pr) {
  const cases = new Map(pr.names().map((n) => [json(pr.caseFile(n)).endpoint, n]));
  return pr.api.all
    .map((e) => {
      const name = cases.get(e.key) || '';
      const old = e.ignored ? [] : findTests(pr, e);
      const body = parameters(e.signature).find((p) => p.annotations.some((a) => /@RequestBody\b/.test(a)));
      const notes = [
        e.ignored && `left out: ${e.ignored}`,
        e.anyVerb && 'accepts every method, tested as GET',
        e.contract && 'path from the OpenAPI file',
        e.extra && 'entered by hand',
      ].filter(Boolean);
      return {
        key: e.key,
        handler: `${e.owner.name}#${e.method.name}`,
        at: `${pr.rel(e.method.type.file)}:${e.method.line}`,
        body: body ? body.type : '',
        returns: returnType(e.signature) || 'void',
        old: old.length,
        name,
        state: e.ignored ? 'left out' : name ? stage(pr, name) : old.length ? 'old test only' : 'no test',
        notes: notes.join('; '),
      };
    })
    .sort((a, b) => (a.handler < b.handler ? -1 : a.handler > b.handler ? 1 : a.key < b.key ? -1 : 1));
}

function explore(pr) {
  const list = rows(pr);
  const { open, contracts, context, unused } = pr.api;
  const count = (f) => list.filter(f).length;
  const total = {
    all: list.length,
    cases: count((r) => r.name && r.state !== 'left out'),
    old: count((r) => r.state === 'old test only'),
    none: count((r) => r.state === 'no test'),
    out: count((r) => r.state === 'left out'),
  };
  const foreign = outside(calledPaths(pr.tests), pr.api.all).slice(0, 30);
  const messages = listeners(pr.java);
  const text = [
    `# API of ${pr.name}`,
    '',
    `${total.all} endpoints: ${total.cases} with a case, ${total.old} with only an old test, ${total.none} without a test, ${total.out} left out.`,
    `Sources: code${contracts.map((f) => `, ${pr.rel(f)}`).join('')}.`,
    ...(context ? [`Context path: ${context}. It is not part of the paths below.`] : []),
    '',
    table(
      ['Endpoint', 'Handler', 'File', 'Request', 'Response', 'Old tests', 'Case', 'State', 'Note'],
      list.map((r) => [r.key, r.handler, r.at, r.body, r.returns, r.old, r.name, r.state, r.notes]),
    ),
    '',
    '## Places that may hide an endpoint',
    '',
    open.length
      ? table(
          ['Place', 'Where', 'Reason'],
          open.map((o) => [o.key, o.at, o.why]),
        )
      : 'none',
    '',
    '## Paths in old tests that match no endpoint',
    '',
    'They belong to another service, or the endpoint was removed, or testferry does not see it.',
    '',
    ...(foreign.length ? foreign.map((p) => `- ${p}`) : ['none']),
    '',
    '## Message listeners',
    '',
    'testferry writes no tests for them.',
    '',
    ...(messages.length ? messages.map((m) => `- ${m}`) : ['none']),
    '',
  ].join('\n');
  return { text, total, open, foreign, context, contracts, unused };
}

const exploreCommands = {
  explore(pr, args, opt) {
    if (opt.openapi) {
      const f = path.resolve(WS, opt.openapi);
      if (!isFile(f)) fail(`File not found: ${opt.openapi} (searched in ${WS})`);
      if (!operations(read(f))) fail(`${opt.openapi} is not an OpenAPI file with paths, in JSON or YAML`);
      const own = json(pr.k('config.json'));
      own.openapi = [...new Set([...[].concat(own.openapi || []), shortPath(f)])];
      write(pr.k('config.json'), `${JSON.stringify(own, null, 2)}\n`);
      pr.cfg.openapi = own.openapi;
      console.log(`Saved in ${pr.conf}: "openapi"`);
    }
    const r = explore(pr);
    const file = pr.k('apis.md');
    write(file, r.text);
    const { all, cases, old, none, out } = r.total;
    console.log(
      `${all} endpoints: ${cases} with a case, ${old} with only an old test, ${none} without a test, ${out} left out`,
    );
    if (r.context) console.log(`Context path: ${r.context}`);
    if (!r.contracts.length)
      console.log(
        'note No OpenAPI file to compare with. If the service can write one: explore --openapi <file>',
      );
    if (r.foreign.length)
      console.log(`note ${r.foreign.length} paths in old tests match no endpoint, see the list`);
    for (const k of r.unused) console.log(`WARN "ignored" in approvals.json names something unknown: ${k}`);
    if (r.open.length) {
      console.log(`OPEN ${r.open.length} places may hide an endpoint:`);
      for (const o of r.open.slice(0, 15)) console.log(`  ${o.key} | ${o.at} | ${o.why}`);
      if (r.open.length > 15) console.log(`  +${r.open.length - 15} more in the list`);
    }
    console.log(`List: ${pr.rel(file)}`);
    if (r.open.length) print(openStep(pr));
    else
      print({
        who: 'agent',
        what: 'the list is complete as far as the code shows. Continue',
        run: pr.cmd('next'),
      });
    return r.open.length ? 1 : 0;
  },
};

module.exports = { explore, exploreCommands };
