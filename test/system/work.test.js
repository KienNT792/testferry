'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const { csvRows } = require('../../src/check');
const {
  EXAMPLE,
  HOME,
  project,
  built,
  readJson,
  readText,
  writeJson,
  writeText,
} = require('../support/workspace');

const GENERATED = [
  'src/test/resources/data/OrderCreate.csv',
  'src/test/java/com/example/orders/OrderCreateTest.java',
  'stubs/OrderCreate-100001-1.json',
  'stubs/OrderCreate-100011-1.json',
];

test('[REQ-10] generates exactly the files of the example', (t) => {
  const w = built(t);
  for (const f of GENERATED)
    assert.equal(readText(w.tests(f)), readText(path.join(EXAMPLE, 'orders-component-test', f)), f);
  assert.equal(
    readText(w.tests('docker/init.sql')),
    readText(path.join(EXAMPLE, 'orders-component-test/docker/init.sql')),
  );
});

test('[REQ-07] generates data that is cleaned first and inserted parents first', (t) => {
  const w = built(t);
  const { rows, open } = csvRows(readText(w.tests(GENERATED[0])), ',');
  assert.equal(open, false);
  assert.deepEqual(rows[1], ['cleanup', 'DELETE FROM ORDER_AUDIT', 'DELETE FROM CUSTOMER_ORDER']);
  const sql = rows.slice(1).flatMap((r) => r.slice(1));
  const lastDelete = sql.findLastIndex((s) => s.startsWith('DELETE'));
  const firstInsert = sql.findIndex((s) => s.startsWith('INSERT'));
  assert.ok(lastDelete < firstInsert);
});

test('[REQ-13] leads from an empty project to a finished test', (t) => {
  const w = project(t, { approved: false });
  const next = () => w.run('next').out;
  assert.match(next(), /NEXT agent: prove the templates/);
  w.run('prep', 'POST /api/v1/orders');
  assert.match(w.run('build', 'OrderCreate').out, /open "\?"/);
  fs.copyFileSync(
    path.join(EXAMPLE, 'testferry-projects/orders/cases/OrderCreate.json'),
    w.data('cases/OrderCreate.json'),
  );
  assert.equal(w.run('gen', 'OrderCreate', '--compare').code, 1);
  assert.match(next(), /NEXT user: approve the templates\. The last comparison \(OrderCreate\)/);
  writeJson(w.data('approvals.json'), { templates: true });
  assert.match(
    next(),
    /NEXT user: add the missing schema objects for OrderCreate: FEE_RULE, PKG_FEE\.CALC_FEE/,
  );
  assert.match(
    next(),
    /RUN {2}node .*testferry\.js"? schema add FEE_RULE,PKG_FEE\.CALC_FEE --write -p orders/,
  );
  w.run('schema', 'add', 'FEE_RULE,PKG_FEE.CALC_FEE', '--write');
  assert.match(next(), /NEXT agent: generate and check OrderCreate/);
  assert.match(w.run('build', 'OrderCreate').out, /OrderCreate: ok\nNEXT agent: run the test of OrderCreate/);
  const done = w.run('run', 'OrderCreate');
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /PASS test run 2[\s\S]*NEXT agent: OrderCreate is finished/);
  assert.match(w.run('status').out, /\| OrderCreate \| POST \/api\/v1\/orders \| 11 \| passed \|/);
  assert.match(next(), /1 passed\nNEXT agent: start GET \/api\/v1\/orders\/\{orderId\} \(1 endpoints/);
});

test('[REQ-13] [REQ-14] continues with failed, changed and removed endpoints', (t) => {
  const w = built(t);
  const next = () => w.run('next').out;
  w.run('changes');
  writeText(w.tests('broken'), '');
  w.run('run', 'OrderCreate');
  assert.match(next(), /1 failed\nNEXT agent: find out why the test of OrderCreate fails[\s\S]*guide fail/);
  fs.rmSync(w.tests('broken'));
  w.run('build', 'OrderCreate', '--run');
  w.replace(w.service('OrderServiceImpl.java'), '"1000000"', '"2000000"');
  w.replace(w.service('OrderRequest.java'), '@Max(5000)', '@Max(6000)');
  assert.match(next(), /NEXT agent: update OrderCreate: POST \/api\/v1\/orders changed in the service/);
  w.replace(w.service('OrderController.java'), 'consumes = {"application/json"}', '"/create"');
  assert.match(next(), /NEXT user: decide about OrderCreate: POST \/api\/v1\/orders no longer exists/);
});

test('[REQ-13] says when the test has to run on a server', (t) => {
  const w = built(t);
  w.edit('config.json', (c) => {
    c.commands.test = '';
  });
  assert.match(w.run('build', 'OrderCreate').out, /still has to run on the server/);
  assert.match(w.run('next', 'Nothing').out, /No case Nothing/);
});

test('[REQ-11] runs the test twice to find data that is left over', (t) => {
  const w = built(t);
  writeText(w.tests('leak'), '');
  const r = w.run('run', 'OrderCreate');
  assert.equal(r.code, 1);
  assert.match(r.out, /PASS test run 1[\s\S]*FAIL test run 2[\s\S]*ORA-00001/);
  assert.match(r.out, /cleanup or cache clearing is incomplete/);
  assert.match(r.out, /NEXT agent: find out why.*\nREAD .*OrderCreate\.test-run-2\.log/);
  // The reason of a failure must not leak secrets into the log that the agent reads.
  assert.doesNotMatch(readText(w.data('work/OrderCreate.test-run-2.log')), /hunter22/);
});

test('[REQ-11] refuses to run a case that was not checked', (t) => {
  const w = built(t);
  w.edit('cases/OrderCreate.json', (s) => {
    s.cases[0].name = 'renamed';
  });
  const r = w.run('run', 'OrderCreate');
  assert.equal(r.code, 2);
  assert.match(r.out, /Run first: .*build OrderCreate/);
});

test('[REQ-10] protects a file that was edited by hand', (t) => {
  const w = built(t);
  fs.appendFileSync(w.tests(GENERATED[1]), '// mine\n');
  assert.match(w.run('check').out, /edited by hand/);
  const r = w.run('build', 'OrderCreate');
  assert.equal(r.code, 2);
  assert.match(r.out, /--force overwrites them/);
  assert.match(w.run('gen', 'OrderCreate', '--compare').out, /\/\/ mine/);
  assert.equal(w.run('build', 'OrderCreate', '--force').code, 0);
  assert.doesNotMatch(readText(w.tests(GENERATED[1])), /mine/);
});

test('[REQ-10] removes files that are no longer generated', (t) => {
  const w = built(t);
  w.edit('cases/OrderCreate.json', (s) => {
    s.cases.pop();
    s.skipped['BR:OrderServiceImpl#create:LimitExceededException'] = 'moved';
  });
  assert.match(w.run('build', 'OrderCreate').out, /removed .*OrderCreate-100011-1\.json/);
  assert.ok(!fs.existsSync(w.tests(GENERATED[3])));
});

test('[REQ-06] [REQ-09] finds every kind of mistake in a case file', (t) => {
  const w = built(t);
  const good = readText(w.data('cases/OrderCreate.json'));
  const order = {
    table: 'CUSTOMER_ORDER',
    row: { ID: 7, ACCOUNT_ID: 1, SYMBOL: 'ABC', QUANTITY: 1, TRADE_DATE: '2026-01-31' },
  };
  const mistakes = [
    ['A1 expected code 201', (s) => (s.cases[0].expected.code = 200)],
    ['A3 fee = 1.5', (s) => (s.cases[0].expected.body.fee = 2)],
    ['A4 needs a note', (s) => delete s.notes.A4],
    ['A4 is LOST', (s) => (s.notes.A4 = 'LOST: no field')],
    ['createOrderWithoutSymbol has no case', (s) => s.cases.splice(1, 1)],
    ['CUSTOMER_ORDER.STATUSX does not exist', (s) => s.cases[0].seed.push(change(order, { STATUSX: 1 }))],
    ['TRADE_DATE is required', (s) => s.cases[0].seed.push(change(order, { TRADE_DATE: undefined }))],
    ['SYMBOL is longer than 10', (s) => s.cases[0].seed.push(change(order, { SYMBOL: 'ABCDEFGHIJK' }))],
    ['QUANTITY needs a number', (s) => s.cases[0].seed.push(change(order, { QUANTITY: 'many' }))],
    ['QUANTITY must not be null', (s) => s.cases[0].seed.push(change(order, { QUANTITY: null }))],
    [
      'so "keep" cannot find an existing row. Add the value',
      (s) => s.cases[0].seed.push({ table: 'ACCOUNT', row: { TIER: 'X' }, keep: true }),
    ],
    [
      '"key" names columns that ACCOUNT does not have: NAME',
      (s) => s.cases[0].seed.push({ table: 'ACCOUNT', row: { ID: 9, TIER: 'X' }, key: ['NAME'] }),
    ],
    ['same primary key', (s) => s.cases[0].seed.push(order, order)],
    ['table NOTHING is not in the init schema', (s) => s.cases[0].seed.push({ table: 'NOTHING', row: {} })],
    ['case id 100001 is used twice', (s) => (s.cases[1].id = '100001')],
    ['set expected.from', (s) => (s.cases[2].expected.from = 'my idea')],
    ['"covers" names an unknown condition', (s) => s.cases[2].covers.push('BVA:quantity:9')],
  ];
  for (const [message, spoil] of mistakes) {
    const spec = JSON.parse(good);
    spoil(spec);
    writeJson(w.data('cases/OrderCreate.json'), spec);
    const r = w.run('check', 'OrderCreate');
    assert.equal(r.code, 1, message);
    assert.ok(r.out.includes(message), `${message}\n${r.out}`);
  }
});
const change = (seed, values) => ({ ...seed, row: { ...seed.row, ...values } });

test('[REQ-09] warns about risks that are not errors', (t) => {
  const w = built(t);
  w.edit('cases/OrderCreate.json', (s) => {
    s.oldTests = ['OrderApiTest#createOrder'];
    s.cases = [s.cases[0], s.cases[2]];
    s.cleanup = [];
    s.shared.seed.shift();
    s.cases[0].stubs = [];
    s.cases[0].request.body = { accountId: 1, note: 'someone@company.org' };
    s.cases[0].seed = [
      {
        table: 'CUSTOMER_ORDER',
        row: { ID: 7, ACCOUNT_ID: 9, SYMBOL: 'A', QUANTITY: 1, TRADE_DATE: '2026-01-31' },
      },
    ];
    delete s.notes.messages;
  });
  const { code, out } = w.run('build', 'OrderCreate');
  assert.equal(code, 0, out);
  for (const message of [
    'createOrderWithoutSymbol also calls this endpoint',
    'the service writes rows to ORDER_AUDIT',
    'case 100001: no stub for GET /price-api/prices/{symbol}',
    'CUSTOMER_ORDER.ACCOUNT_ID = 9 has no parent row in ACCOUNT',
    'the endpoint sends messages',
    'looks like an e-mail address',
    'test conditions are not covered',
  ])
    assert.ok(out.includes(message), `${message}\n${out}`);
});

test('[REQ-07] [REQ-09] explains rows of a table without a primary key', (t) => {
  const w = built(t);
  fs.appendFileSync(
    w.tests('docker/init.sql'),
    'CREATE TABLE APP_CONFIG (ID NUMBER(5) NOT NULL, VAL VARCHAR2(10));\n',
  );
  const add = (extra) =>
    w.edit('cases/OrderCreate.json', (s) => {
      s.shared.seed = [
        ...s.shared.seed.filter((r) => r.table !== 'APP_CONFIG'),
        { table: 'APP_CONFIG', row: { ID: 6, VAL: 'x' }, ...extra },
      ];
    });
  add({});
  assert.match(
    w.run('build', 'OrderCreate').out,
    /WARN shared: APP_CONFIG has no primary key.*every run adds the row again\. Add for example "key": \["ID"\]/,
  );
  add({ keep: true });
  assert.match(
    w.run('build', 'OrderCreate').out,
    /ERROR shared: APP_CONFIG has no primary key, so "keep" cannot find/,
  );
  add({ keep: true, key: ['ID'] });
  const r = w.run('build', 'OrderCreate');
  assert.doesNotMatch(r.out, /APP_CONFIG/);
  const csv = readText(w.tests(GENERATED[0]));
  assert.match(csv, /SELECT 6, 'x' FROM DUAL WHERE NOT EXISTS \(SELECT 1 FROM APP_CONFIG WHERE ID = 6\)/);
  assert.doesNotMatch(csv, /DELETE FROM APP_CONFIG/);
});

test('[REQ-12] needs a person for fakes, lost assertions and observed values', (t) => {
  const w = project(t);
  w.run('prep', 'PUT /api/v1/orders/{id}/cancel');
  w.edit('cases/OrderCancel.json', (s) => {
    const c = s.cases[0];
    c.name = 'cancel';
    c.request.path = '/api/v1/orders/5/cancel';
    c.request.body = '';
    c.expected = { from: 'observed', code: 204, body: '' };
    c.seed = [];
  });
  const id = readJson(w.data('cases/OrderCancel.json')).cases[0].id;
  const r = w.run('build', 'OrderCancel');
  assert.equal(r.code, 1);
  assert.match(r.out, /PRC_CANCEL_ORDER looks FAKE/);
  assert.match(r.out, new RegExp(`approve "OrderCancel\\.${id}"`));
  writeJson(w.data('approvals.json'), {
    templates: true,
    fakes: ['PRC_CANCEL_ORDER'],
    observed: [`OrderCancel.${id}`],
  });
  const approved = w.run('build', 'OrderCancel');
  assert.equal(approved.code, 0, approved.out);
  assert.match(w.run('report').out, /Report: /);
  const report = readText(w.data('report.md'));
  assert.match(report, /PRC_CANCEL_ORDER: the database routine is a fake/);
  assert.match(report, new RegExp(`OrderCancel\\.${id}: the expected values come from the running service`));
});

test('[REQ-19] reports traceability, coverage and results', (t) => {
  const w = built(t);
  const measure = (name) => {
    const m = new RegExp(`\\| ${name} \\| ([^|]*) \\|`).exec(readText(w.data('report.md')));
    return m && m[1];
  };
  w.run('report');
  assert.equal(measure('Cases not run'), '11');
  w.run('run', 'OrderCreate');
  assert.match(w.run('report').out, /11 of 11 cases passed, 13 of 16 test conditions covered/);
  assert.equal(measure('Endpoints with cases'), '1 of 3 (33%)');
  assert.equal(measure('Cases passed'), '11 of 11');
  const text = readText(w.data('report.md'));
  assert.match(
    text,
    /\| 100001 \| createOrder \| old test OrderApiTest#createOrder \| EP:order_side:BUY \| PASSED \|/,
  );
  assert.match(
    text,
    /\| 100005 \| rejectQuantityZero \| spec ORD-12 criterion 2 \| BVA:quantity:0 \| PASSED \|/,
  );
  writeText(w.tests('broken'), '');
  w.run('run', 'OrderCreate');
  w.run('report');
  assert.equal(measure('Cases failed'), '11');
});

test('[REQ-06] does not mistake generated tests for old tests', (t) => {
  const w = built(t);
  // A colleague gets the generated test from Git, but not the local state.
  fs.rmSync(w.data('work'), { recursive: true });
  const template = w.data('templates/test.java.tpl');
  w.replace(template, '.request("{{method}}", ', '.post(');
  const r = w.run('build', 'OrderCreate', '--force');
  assert.match(r.out, /OrderCreate: ok\n/);
  fs.rmSync(w.data('work'), { recursive: true });
  assert.match(w.run('build', 'OrderCreate').out, /OrderCreate: ok\n/);
});

test('[REQ-16] blocks writing calls through the installed hook', (t) => {
  const w = project(t);
  assert.match(w.run('init', '--guard').out, /No database MCP server/);
  writeJson(w.path('.kiro/settings/mcp.json'), { mcpServers: { 'shared-db': { command: 'x' } } });
  assert.match(w.run('doctor').out, /no write guard for shared-db/);
  assert.match(w.run('init', '--guard').out, /everything except reading for: shared-db/);
  assert.match(w.run('doctor').out, /ok +write guard for shared-db/);

  const hook = () => readJson(w.path('.kiro/hooks/testferry-db-guard.json')).hooks[0];
  assert.equal(hook().matcher, '@shared-db');
  assert.equal(hook().trigger, 'PreToolUse');
  const call = (sql) =>
    spawnSync(hook().action.command, {
      shell: true,
      input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'run', tool_input: { sql } }),
      encoding: 'utf8',
      cwd: w.home,
      env: { ...process.env, TESTFERRY_WORKSPACE: w.dir },
    });
  assert.deepEqual([call('select 1 from dual').status, call('select 1 from dual').stderr], [0, '']);
  const blocked = call('UPDATE T SET A = 1');
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /starts with UPDATE/);

  // Strict: only the queries that dbquery printed.
  w.run('init', '--guard=strict');
  w.run('prep', 'GET /api/v1/orders/{id}');
  writeJson(w.data('approvals.json'), { templates: true, dbTables: ['*'] });
  const { out } = w.run('dbquery', 'OrderGet', '--where', 'CUSTOMER_ORDER: ID = 5');
  const query = /SELECT[\s\S]*?ROWNUM <= 5/.exec(out)[0];
  assert.equal(call(query).status, 0);
  assert.equal(call(query.replace('= 5', '= 6')).status, 2);
  assert.equal(call('select * from CUSTOMER_ORDER').status, 2);
});

test('[REQ-18] uses exit codes and explains wrong use', (t) => {
  const w = project(t);
  const expected = [
    [['--version'], 0, new RegExp(`^${readJson(path.join(HOME, 'package.json')).version}\\n$`)],
    [[], 0, /Usage: /],
    [['nothing'], 2, /Unknown command: nothing\.\nCommands: .*prep/],
    [['migrate'], 2, /Did you mean "prep"\?/],
    [['pairs'], 2, /Did you mean "pair"\?/],
    [['toString'], 2, /Unknown command: toString/],
    [['help'], 0, /^testferry [\d.]+\. Usage[\s\S]*Exit codes/],
    [['-h'], 0, /Exit codes/],
    [['help', 'prep'], 0, /^Usage: .*\n {2}prep "POST \/orders".*\n +\[--name.*\nAll commands: .* help\n$/],
    [['prep', '--help'], 0, / {2}prep "POST/],
    [['help', 'cluster'], 0, /More: .* guide cluster/],
    [['help', 'case'], 0, /^# Fill a case file/],
    [['help', 'nothing'], 0, /Exit codes/],
    [['version'], 0, /^\d+\.\d+\.\d+\n$/],
    [['plan', '--fast'], 2, /Unknown option --fast for "plan"/],
    [['build', 'Nothing'], 2, /No case file .*Nothing\.json/],
    [['status'], 0, /No case files yet/],
  ];
  for (const [args, code, text] of expected) {
    const r = w.run(...args);
    assert.equal(r.code, code, `${args}: ${r.out}`);
    assert.match(r.out, text);
  }
  w.run('prep', 'GET /api/v1/orders/{id}');
  w.edit('cases/OrderGet.json', (s) => {
    s.name = 'X & echo injected';
  });
  assert.match(w.run('build', 'OrderGet').out, /"name" must be a valid Java name/);
  writeText(w.data('config.json'), '{');
  const broken = w.run('plan');
  assert.equal(broken.code, 2);
  assert.match(broken.out, /config\.json is not valid JSON/);
});

test('[REQ-20] needs no other package and ships only the tool', () => {
  const pkg = readJson(path.join(HOME, 'package.json'));
  assert.equal(pkg.dependencies, undefined);
  const files = ['bin', 'src'].flatMap((d) =>
    fs
      .readdirSync(path.join(HOME, d), { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(HOME, d, e.name)),
  );
  const builtIn = new Set(require('module').builtinModules);
  for (const f of files)
    for (const m of readText(f).matchAll(/require\('([^']+)'\)/g))
      assert.ok(m[1].startsWith('.') || builtIn.has(m[1]), `${f} needs ${m[1]}`);
});
