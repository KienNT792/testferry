'use strict';
const fs = require('fs');
const path = require('path');
const { read, isFile, isDir, uniq, fail, write, walk } = require('./util');
const { WS } = require('./paths');
const { placeholders, mask, hash } = require('./project');
const { context, stage } = require('./seed');
const { print, projectStep } = require('./next');

// Reads the results of a build that ran somewhere else, for example as a Kubernetes Job that Jenkins started.
// It understands JUnit XML (Surefire, Failsafe, Serenity) and the JSON files of a Serenity report.

const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) =>
  s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    if (hex || dec) {
      const n = parseInt(hex || dec, hex ? 16 : 10);
      return n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return ENTITY[name] || all;
  });
const attributes = (text) =>
  Object.fromEntries(
    [...text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], decode(m[2] ?? m[3])]),
  );
const TAG = (name) => `<${name}\\b((?:\\s+[\\w:.-]+\\s*=\\s*(?:"[^"]*"|'[^']*'))*)\\s*(\\/?)>`;
const plain = (text) =>
  decode(
    text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')),
  );

// Errors that say that a part of the stack was not reachable. Then the test itself proves nothing.
const ENVIRONMENT = new RegExp(
  [
    'Connection refused|ConnectException|UnknownHost|NoRouteToHost|connect timed out|HttpHostConnect',
    'SocketTimeout|Connection reset|CannotGetJdbcConnection|The Network Adapter could not',
    'ORA-(?:12\\d{3}|0103[34]|01089|17002)|Failed to update metadata|AmqpConnect|RedisConnection',
    'FATAL: (?:the database system is|sorry, too many clients)|The connection attempt failed',
    'but was:?\\s*<?50[34]\\b',
  ].join('|'),
  'i',
);
const failure = (text, kind) => (kind === 'compromised' || ENVIRONMENT.test(text) ? 'blocked' : 'failed');

function junit(text) {
  const out = [];
  const open = new RegExp(TAG('testcase'), 'g');
  for (const m of text.matchAll(open)) {
    const a = attributes(m[1]);
    const from = m.index + m[0].length;
    const end = m[2] ? from : text.indexOf('</testcase>', from);
    const body = text.slice(from, end === -1 ? text.length : end);
    const bad = new RegExp(`${TAG('(failure|error|compromised)')}([\\s\\S]*?)(?:</\\1>|$)`).exec(body);
    const why = bad ? attributes(bad[2]) : {};
    const detail = bad ? [why.type, why.message, bad[3] ? '' : plain(bad[4])].filter(Boolean).join('\n') : '';
    out.push({
      type: a.classname || '',
      names: [a.name || ''],
      status: bad ? failure(detail, bad[1]) : /<skipped\b/.test(body) ? 'skipped' : 'passed',
      message: bad ? why.message || detail.split('\n')[0] : '',
      detail,
      source: 'JUnit',
    });
  }
  return out;
}

const SERENITY = {
  SUCCESS: 'passed',
  FAILURE: 'failed',
  ERROR: 'failed',
  UNSUCCESSFUL: 'failed',
  COMPROMISED: 'blocked',
};
function serenity(text) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    return [];
  }
  // The report folder also holds JSON files about requirements and settings.
  if (!o || typeof o.result !== 'string' || !(o.testCaseName || o.userStory) || !(o.name || o.title))
    return [];
  const chain = [];
  for (let c = o.testFailureCause; c && chain.length < 5; c = c.rootCause) chain.push(c);
  const detail = chain.map((c) => [c.errorType, c.message].filter(Boolean).join(': ')).join('\n');
  const status = (r) => {
    const s = SERENITY[String(r).toUpperCase()] || 'skipped';
    return s === 'failed' ? failure(detail) : s;
  };
  const table = o.dataTable && Array.isArray(o.dataTable.rows) ? o.dataTable.rows : [];
  return [
    {
      type: o.testCaseName || (o.userStory && o.userStory.storyClassName) || '',
      names: [o.methodName, o.name, o.title].filter(Boolean),
      status: status(o.result),
      message: (chain[0] && chain[0].message) || o.testFailureMessage || '',
      detail,
      // A data-driven test is one result with a row for each line of the data file.
      rows: table.map((r) => ({
        values: (r.values || []).map(String),
        status: status(r.result || o.result),
      })),
      ran: /[Zz]|[+-]\d\d:?\d\d/.test(String(o.startTime || '').slice(10))
        ? Date.parse(String(o.startTime).replace(/\[.*\]$/, '')) || 0
        : 0,
      source: 'Serenity',
    },
  ];
}

const MAX_FILE = 30000000;
function readResults(target) {
  const files = isDir(target) ? walk(target, ['.xml', '.json'], [], /^$/) : [target];
  return files
    .filter((f) => fs.statSync(f).size <= MAX_FILE)
    .flatMap((f) => (/\.xml$/i.test(f) ? junit(read(f)) : serenity(read(f))));
}

const simple = (type) => type.split(/[.$]/).filter(Boolean).pop() || '';
const norm = (s) =>
  s
    .replace(/[([].*$/s, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();
const hasId = (text, id) => new RegExp(`(^|[^\\w])${id.replace(/\W/g, '\\$&')}([^\\w]|$)`).test(text);

// Finds the results that belong to one case.
function resultsOf(tests, suite, c) {
  const id = String(c.id);
  const out = [];
  for (const t of tests) {
    const own = simple(t.type) === suite.testClass;
    const row = (t.rows || []).filter((r) => r.values.includes(id));
    if (row.length) out.push(...row.map((r) => ({ ...t, status: r.status, rows: undefined })));
    else if (t.names.some((n) => hasId(n, id)) || (own && t.names.some((n) => norm(n) === norm(c.name))))
      out.push(t);
    // The preparation of the class failed, so none of its tests ran.
    else if (
      own &&
      t.status !== 'passed' &&
      t.names.every((n) => !n || simple(n) === suite.testClass || n === 'initializationError')
    )
      out.push(t);
  }
  // Serenity knows more than the JUnit file of the same run: it separates errors of the environment.
  const best = out.some((t) => t.source === 'Serenity') ? out.filter((t) => t.source === 'Serenity') : out;
  return best;
}
const WORST = ['failed', 'blocked', 'skipped', 'passed'];
const worst = (list) => WORST.find((s) => list.some((t) => t.status === s));

const resultCommands = {
  results(pr, args, opt) {
    if (!args[0]) fail('Usage: testferry results <folder or file> [--build <number>] [--image <tag>]');
    const target = [path.resolve(args[0]), path.resolve(WS, args[0])].find((f) => isDir(f) || isFile(f));
    if (!target) fail(`Not found: ${args[0]}`);
    if (/\.(zip|t?gz|tar)$/i.test(target)) fail(`Unpack ${args[0]} first, then name the folder`);
    const tests = readResults(target);
    if (!tests.length) fail(`No JUnit XML and no Serenity JSON in ${args[0]}`);

    const build = opt.build || process.env.BUILD_NUMBER || '';
    const store = pr.results();
    const used = new Set();
    let bad = 0;
    console.log(`${build ? `Build ${build}: ` : ''}${tests.length} results read`);
    for (const n of pr.names()) {
      const text = read(pr.caseFile(n));
      if (placeholders(JSON.parse(text)).length) continue;
      const spec = pr.spec(n);
      const suite = { testClass: context(pr, spec).testClass || `${n}Test` };
      const found = spec.cases.map((c) => ({ c, list: resultsOf(tests, suite, c) }));
      const all = found.flatMap((x) => x.list);
      all.forEach((t) => used.add(`${t.type} ${t.names.join()}`));
      if (!all.length) {
        if (stage(pr, n) === 'waiting') console.log(`${n}: not in this build`);
        continue;
      }
      const ran = Math.max(0, ...all.map((t) => t.ran || 0));
      const built = Date.parse(pr.state(n).built || '') || 0;
      if (ran && built && ran < built) {
        console.log(`${n}: ignored, the build ran before the files were generated the last time`);
        continue;
      }
      const cases = {};
      const log = [];
      for (const { c, list } of found) {
        const status = worst(list) || 'not run';
        cases[c.id] = { status };
        const t = list.find((x) => x.status === status);
        if (!t || !['failed', 'blocked'].includes(status)) continue;
        const message = mask(t.message.split('\n').find((x) => x.trim()) || '').slice(0, 200);
        cases[c.id].message = message;
        log.push(
          `## ${c.id} ${c.name}: ${status}`,
          '',
          mask(t.detail).split('\n').slice(0, 40).join('\n'),
          '',
        );
      }
      const count = (s) => Object.values(cases).filter((x) => x.status === s).length;
      store.suites[n] = {
        hash: hash(text),
        ...(build && { build }),
        ...(opt.image && { image: opt.image }),
        ...(ran && { ran: new Date(ran).toISOString() }),
        cases,
      };
      if (log.length) write(pr.k(`work/${n}.cluster.log`), log.join('\n'));
      const parts = ['passed', 'failed', 'blocked', 'skipped', 'not run']
        .filter(count)
        .map((s) => `${count(s)} ${s}`);
      console.log(`${n}: ${parts.join(', ')}`);
      for (const c of spec.cases) {
        const r = cases[c.id];
        if (r.status === 'passed') continue;
        bad++;
        console.log(`  ${r.status.toUpperCase()} ${c.id} ${c.name}${r.message ? `: ${r.message}` : ''}`);
      }
    }
    pr.saveResults(store);
    const other = uniq(tests.map((t) => `${t.type} ${t.names.join()}`)).filter((k) => !used.has(k)).length;
    if (other) console.log(`note ${other} tests of the build belong to no case, for example old tests`);
    print(projectStep(pr));
    return bad ? 1 : 0;
  },
};

module.exports = { junit, serenity, readResults, resultsOf, worst, resultCommands };
