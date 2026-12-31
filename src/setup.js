'use strict';
const os = require('os');
const { PLACEHOLDER, read, isFile, uniq, write } = require('./util');
const { trace } = require('./trace');
const { parseTemplate } = require('./template');
const { WS, CMD } = require('./paths');
const { json, placeholders, mask } = require('./project');
const { isTest, findTests, overview, wrongNames } = require('./old-tests');
const { unfinished, listeners } = require('./shape');
const { mcpServers } = require('./dbquery');
const { otherDatabases } = require('./datasources');
const { guarded } = require('./guard');
const { guessChart } = require('./repos');
const { table, tableState, routineState, routineTables, stage } = require('./seed');

const DEFAULT_CONFIG = {
  tests: 'src/test/java',
  initSchema: PLACEHOLDER,
  firstId: 100001,
  csvDelimiter: ',',
  csvUnevenRows: false,
  cleanedTables: [],
  testClass: '{{suite}}Test',
  sensitiveColumns: [],
  publicColumns: [],
  dbSchema: '',
  dbMcp: '',
  outputs: [
    { per: 'endpoint', template: 'templates/data.csv.tpl', path: PLACEHOLDER },
    { per: 'stub', template: 'templates/stub.json.tpl', path: PLACEHOLDER },
    { per: 'endpoint', template: 'templates/test.java.tpl', path: PLACEHOLDER },
  ],
  commands: { compile: PLACEHOLDER, test: PLACEHOLDER },
};
const SAMPLE_TEMPLATES = {
  'templates/data.csv.tpl':
    'TESTFERRY-SAMPLE,replace this file\ncase_id,sql_1,sql_2\n{{#cleanupPairs}}\n0,{{csv 0}},{{csv 1}}\n{{/cleanupPairs}}\n{{#cases}}\n{{#dmlPairs}}\n{{csv id}},{{csv 0}},{{csv 1}}\n{{/dmlPairs}}\n{{/cases}}\n',
  'templates/stub.json.tpl':
    '{\n  "TESTFERRY-SAMPLE": "replace this file",\n  "request": { "method": {{json stub.method}}, "urlPath": {{json stub.path}} },\n  "response": { "status": {{stub.status}}, "jsonBody": {{json stub.body}} }\n}\n',
  'templates/test.java.tpl':
    '// TESTFERRY-SAMPLE, replace this file\nclass {{testClass}} {\n{{#cases}}\n    @Test\n    void {{name}}() {\n        given().when().{{#method}}{{method}}{{/method}}("{{java request.path}}");\n        verify({{expected.code}}, "{{java expected.body}}");\n    }\n\n{{/cases}}\n}\n',
};

function compare(pr, list) {
  let bad = 0;
  const norm = (t) =>
    t
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  for (const o of list) {
    const f = pr.p(o.file);
    if (!isFile(f)) {
      bad++;
      console.log(`MISSING ${o.file}`);
      continue;
    }
    const a = norm(read(f));
    const b = norm(o.text);
    const rest = b.slice();
    const only = a.filter((l) => {
      const i = rest.indexOf(l);
      if (i >= 0) {
        rest.splice(i, 1);
        return false;
      }
      return true;
    });
    if (!only.length && !rest.length) {
      const order = a.join('\n') !== b.join('\n');
      console.log(`${order ? 'ORDER  ' : 'SAME   '} ${o.file}`);
      continue;
    }
    bad++;
    console.log(`DIFFERS ${o.file}: ${only.length} lines only in the file, ${rest.length} only in testferry`);
    only.slice(0, 8).forEach((l) => console.log(`  file      - ${mask(l).slice(0, 200)}`));
    rest.slice(0, 8).forEach((l) => console.log(`  testferry + ${mask(l).slice(0, 200)}`));
  }
  return bad;
}

function planRows(pr) {
  const byEndpoint = new Map(
    pr.names().map((n) => {
      const s = json(pr.caseFile(n));
      return [s.endpoint, n];
    }),
  );
  return pr.endpoints
    .map((e) => {
      const t = trace(pr.java, e.method);
      const tabs = uniq([...t.tables, ...t.routines.flatMap((r) => routineTables(pr, r))]);
      const missing = [
        ...tabs.filter((x) => tableState(pr, x) !== 'IN INIT'),
        ...t.routines.filter((x) => !routineState(pr, x).startsWith('IN INIT')),
      ];
      const open = unfinished(t.methods);
      const old = findTests(pr, e);
      const n = byEndpoint.get(`${e.verb} ${e.path}`);
      const st = n ? stage(pr, n) : open.length ? 'not ready' : 'new';
      return {
        key: `${e.verb} ${e.path}`,
        tests: old.length,
        tabs: tabs.length,
        routines: t.routines.length,
        down: t.downstream.length,
        missing,
        st,
        size: tabs.length + 2 * t.routines.length + 2 * t.downstream.length + 3 * missing.length,
      };
    })
    .sort((a, b) => (a.tests ? 0 : 1) - (b.tests ? 0 : 1) || a.size - b.size);
}

// Old tests that belong to no endpoint would be forgotten in a migration, so they are named.
function oldTestReport(pr) {
  const all = overview(pr);
  if (!all.length) return;
  const f = pr.k('work/old-tests.md');
  const none = all.filter((o) => !o.found.length);
  write(
    f,
    `# Old tests and their endpoints\n\nA guess compares only names. Check it, then add it to ${pr.conf}: "oldTests": { "GET /path": ["TestClass"] }\n\n${table(
      ['Test', 'Endpoint', 'Found by'],
      [...none, ...all.filter((o) => o.found.length)].map((o) => [
        o.key,
        o.found.map((x) => x.key).join(', ') || (o.guess ? `${o.guess} ?` : 'unknown'),
        o.found.length
          ? uniq(o.found.map((x) => x.how)).join(', ')
          : `${o.guess ? 'guess by name' : 'nothing'}${o.lost.length ? `, missing: ${o.lost.join(', ')}` : ''}`,
      ]),
    )}\n`,
  );
  for (const k of wrongNames(pr))
    console.log(`WARN  "oldTests" in ${pr.conf} names ${k}, which is no endpoint of the service`);
  const lost = uniq(all.flatMap((o) => o.lost));
  console.log(`Old tests: ${all.length - none.length} of ${all.length} belong to an endpoint. ${pr.rel(f)}`);
  if (none.length)
    console.log(
      `WARN  ${none.length} old tests without an endpoint, ${none.filter((o) => o.guess).length} with a guess by name`,
    );
  if (lost.length)
    console.log(
      `WARN  ${lost.length} classes come from a library that testferry cannot find: ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ', ...' : ''}. Add the jar to "libraries" in ${pr.conf}`,
    );
}

const setupCommands = {
  doctor(pr) {
    let bad = 0;
    const line = (ok, t) => {
      if (!ok) bad++;
      console.log(`${ok ? 'ok   ' : 'ERROR'} ${t}`);
    };
    line(Number(process.versions.node.split('.')[0]) >= 18, `Node.js ${process.versions.node}`);
    for (const k of ['service', 'testRepo', 'db', 'tests', 'initSchema']) {
      if (k === 'db' && !pr.cfg.db) {
        console.log('note  no database repository in the pair');
        continue;
      }
      try {
        line(true, `${k}: ${pr.rel(pr.need(k))}`);
      } catch (e) {
        line(false, e.message);
      }
    }
    for (const k of placeholders(pr.cfg))
      if (!['service', 'db', 'testRepo', 'tests', 'initSchema'].includes(k))
        line(false, `${pr.conf}: "${k}" is still "?"`);
    for (const o of pr.cfg.outputs || []) {
      const f = pr.k(o.template);
      if (!isFile(f)) {
        line(false, `template not found: ${o.template}`);
        continue;
      }
      try {
        parseTemplate(read(f), o.template);
        line(
          !/TESTFERRY-SAMPLE/.test(read(f)),
          /TESTFERRY-SAMPLE/.test(read(f)) ? `${o.template} is still the sample` : o.template,
        );
      } catch (e) {
        line(false, e.message);
      }
    }
    const chart = guessChart(pr.repo);
    if (pr.cfg.cluster)
      console.log(`ok    cluster: results come from a build. Check the chart with: ${pr.cmd('cluster')}`);
    else if (chart)
      console.log(
        `note  Helm chart found. If the tests run in Kubernetes, add to ${pr.conf}: "cluster": { "chart": "${chart}" }`,
      );
    else
      console.log(
        `note  no Helm chart in the test repository. If the tests will run in Kubernetes: ${pr.cmd('stack --like <branch>')}`,
      );
    let dialect = null;
    try {
      dialect = pr.dialect;
      const { kinds } = otherDatabases(pr.java, dialect);
      console.log(
        `ok    database: ${dialect.name}${kinds.length ? `. The service also uses ${kinds.join(' and ')}. "dbKind" in ${pr.conf} chooses between oracle and postgres` : ''}`,
      );
    } catch (e) {
      line(false, e.message);
    }
    const mcp = mcpServers(pr.cfg.dbMcp, dialect);
    console.log(
      mcp.length
        ? `ok    database MCP: ${mcp.map((x) => `${x.name} (${x.scope} settings)`).join(', ')}`
        : `note  no database MCP server found in .kiro/settings/mcp.json. If it has an unusual name, set "dbMcp" in ${pr.conf}`,
    );
    for (const x of mcp)
      if (x.auto.length)
        console.log(
          `WARN  ${x.name} runs ${x.auto.join(', ')} without asking (autoApprove). Remove tools that can run SQL`,
        );
    for (const x of mcp)
      console.log(
        guarded([WS, os.homedir()], x.name)
          ? `ok    write guard for ${x.name}. Restart the Kiro session once after installing it`
          : `WARN  no write guard for ${x.name}: an agent could change data. Run: ${CMD} init --guard`,
      );
    if (bad) return 1;
    const n = (s, k) => s.objects.filter((o) => o.kind === k).length;
    line(pr.endpoints.length > 0, `${pr.endpoints.length} endpoints in the service`);
    line(
      pr.tests.types.length > 0,
      `${pr.tests.types.flatMap((t) => t.methods.filter(isTest)).length} test methods`,
    );
    for (const k of pr.cfg.db ? ['init', 'db'] : ['init'])
      line(
        pr[k].objects.length > 0,
        `${k}: ${n(pr[k], 'TABLE')} tables, ${n(pr[k], 'PROCEDURE')} procedures, ${n(pr[k], 'FUNCTION')} functions, ${n(pr[k], 'PACKAGE BODY')} package bodies`,
      );
    return bad ? 1 : 0;
  },
  plan(pr) {
    const rows = planRows(pr);
    const f = pr.k('work/plan.md');
    write(
      f,
      `# Plan\n\nSmallest first. "Missing" objects are shared: add them once with \`schema add\`.\n\n${table(
        ['Endpoint', 'Old tests', 'Tables', 'Routines', 'Downstream', 'Missing in init', 'Status'],
        rows.map((r) => [r.key, r.tests, r.tabs, r.routines, r.down, r.missing.join(', '), r.st]),
      )}\n`,
    );
    const count = {};
    rows.forEach((r) => {
      count[r.st] = (count[r.st] || 0) + 1;
    });
    console.log(
      `${rows.length} endpoints: ${Object.entries(count)
        .map(([k, v]) => `${v} ${k}`)
        .join(', ')}. ${rows.filter((r) => !r.tests).length} without an old test.`,
    );
    if (pr.api.open.length)
      console.log(`WARN  ${pr.api.open.length} places may hide more endpoints. Run: ${pr.cmd('explore')}`);
    oldTestReport(pr);
    const miss = {};
    rows.forEach((r) =>
      r.missing.forEach((m) => {
        miss[m] = (miss[m] || 0) + 1;
      }),
    );
    const top = Object.entries(miss).sort((a, b) => b[1] - a[1]);
    if (top.length)
      console.log(
        `Missing in init (endpoints): ${top
          .slice(0, 15)
          .map(([k, v]) => `${k} (${v})`)
          .join(', ')}${top.length > 15 ? `, +${top.length - 15} more` : ''}`,
      );
    rows
      .filter((r) => r.tests && r.st === 'new')
      .slice(0, 5)
      .forEach((r, i) => console.log(`${i ? '      ' : 'Next: '}${r.key}`));
    const l = listeners(pr.java);
    if (l.length)
      console.log(
        `Not covered: ${l.length} message listeners (${l.slice(0, 8).join(', ')}${l.length > 8 ? ', ...' : ''})`,
      );
    console.log(`Full list: ${pr.rel(f)}`);
  },
};

module.exports = { DEFAULT_CONFIG, SAMPLE_TEMPLATES, compare, planRows, setupCommands };
