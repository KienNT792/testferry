'use strict';
// Proves the support for PostgreSQL with a real database: the generated data twice, the masked queries, and "schema
// pull". It reads the invented shared database "sit" through an MCP server, loads the written files into an empty one
// with the script of the Helm chart, reads that one in the same way, and compares both results.
// Usage: node scripts/postgres/check.js. PGHOST, PGPORT, PGUSER and PGPASSWORD name a server and an administrator.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const { csvRows } = require('../../src/check');
const { toPostgres } = require('./example');

const root = path.join(__dirname, '../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'testferry postgres-'));
const PASSWORD = 'tests';
const run = (command, args, options = {}) => {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...options });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const asUser = (user) => ({ ...process.env, PGUSER: user, PGPASSWORD: PASSWORD });
function sql(database, text, env = process.env) {
  const r = run('psql', ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-d', database], {
    input: text,
    env,
  });
  if (r.code) throw new Error(`${database}: ${r.out}`);
  return r.out;
}
const list = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .map((f) => String(f).replace(/\\/g, '/'))
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();
const edit = (f, change) =>
  fs.writeFileSync(f, JSON.stringify(change(JSON.parse(fs.readFileSync(f, 'utf8')))));

function workspace(name) {
  const ws = path.join(work, name);
  fs.cpSync(path.join(root, 'examples/orders-workspace'), ws, { recursive: true });
  toPostgres(ws);
  const data = path.join(ws, 'testferry-projects/orders');
  const ferry = (...args) => {
    const r = run(process.execPath, [path.join(root, 'bin/testferry.js'), ...args], {
      env: { ...process.env, TESTFERRY_WORKSPACE: ws, PGPASSWORD: PASSWORD },
    });
    console.log(`--- ${args.join(' ')} (${name})\n${r.out}`);
    return r;
  };
  return { ws, data, ferry };
}
function database(name) {
  sql(
    'postgres',
    `DROP DATABASE IF EXISTS ${name};\nDROP ROLE IF EXISTS ${name};\nCREATE ROLE ${name} LOGIN SUPERUSER PASSWORD '${PASSWORD}';\nCREATE DATABASE ${name} OWNER ${name};`,
  );
}
function load(name, dir) {
  // The script works in /schema and writes to /tmp, as in the container.
  const text = fs
    .readFileSync(path.join(root, 'src/stack-files/ci/load-schema-postgres.sh'), 'utf8')
    .replaceAll('/tmp/', '$OUT/')
    .replace('cd /schema', 'cd "$IN"');
  const out = fs.mkdtempSync(path.join(work, 'out-'));
  const r = run('sh', ['-c', text.replaceAll('$OUT/', `"$OUT"/`)], {
    env: { ...asUser(name), POSTGRES_USER: name, POSTGRES_DB: name, IN: dir, OUT: out },
  });
  console.log(r.out);
  assert.match(r.out, /init schema loaded, 0 errors/, r.out);
}

// 1. The generated data, twice, and the masked queries.
const own = workspace('orders');
edit(path.join(own.data, 'approvals.json'), () => ({ templates: true, dbTables: ['*'] }));
assert.equal(own.ferry('build', 'OrderCreate', '--force').code, 0);
own.ferry('prep', 'GET /api/v1/orders/{id}');
assert.equal(own.ferry('dbquery', 'OrderGet', '--where', 'CUSTOMER_ORDER: ID = 5').code, 0);
database('orders');
load('orders', path.dirname(path.join(own.ws, 'orders-component-test/docker/init.sql')));
const seed = csvRows(
  fs.readFileSync(path.join(own.ws, 'orders-component-test/src/test/resources/data/OrderCreate.csv'), 'utf8'),
  ',',
)
  .rows.slice(1)
  .flatMap((r) => r.slice(1))
  .filter(Boolean)
  .map((s) => `${s};\n`)
  .join('');
const { dml } = require('../../src/seed');
const { loadSchema } = require('../../src/sql');
const { DIALECTS } = require('../../src/dialect');
const typed = dml(
  loadSchema(path.join(own.ws, 'orders-db'), DIALECTS.postgres),
  [
    {
      table: 'ACCOUNT',
      row: {
        ID: 2,
        TIER: 5,
        OWNER_NAME: "Jane O'Roe",
        PHONE_NUMBER: '5550100',
        ACTIVE: 0,
        TAGS: ['a', 'b "c" \\ d', null],
        DETAILS: { note: "it's" },
        displayName: 'x',
      },
    },
    {
      table: 'CUSTOMER_ORDER',
      row: {
        ID: 5,
        ACCOUNT_ID: 2,
        SYMBOL: 'ABC',
        STATUS: 'DONE',
        QUANTITY: 2,
        TRADE_DATE: '2026-01-31',
        CREATED_AT: '2026-01-31 10:00:00',
      },
    },
    { table: 'FEE_RULE', keep: true, row: { TIER: 'GOLD', RATE: 0.5 } },
  ],
  DIALECTS.postgres,
);
const rows = [...typed.cleanup, ...typed.insert].map((s) => `${s};\n`).join('');
const answer = sql(
  'orders',
  `${seed}${seed}${rows}${rows}${fs.readFileSync(path.join(own.data, 'work/OrderGet.query.sql'), 'utf8')}
SELECT 'TAGS ' || tags[2] || active || (details->>'note') FROM account WHERE id = 2;
SELECT 'FEE ' || calc_fee('GOLD', 15);`,
  asUser('orders'),
);
console.log(answer);
assert.match(answer, /^TAGS b "c" \\ dfalseit's$/m);
assert.match(answer, /^FEE 1\.50$/m);
assert.doesNotMatch(answer, /Roe|5550100/, 'a sensitive value is not masked');

// 2. "schema pull".
function pull(name) {
  const { ws, data, ferry } = workspace(`pull-${name}`);
  edit(path.join(data, 'config.json'), (c) => ({ ...c, initSchema: '?' }));
  fs.rmSync(path.join(ws, 'orders-component-test/docker'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.kiro/settings'), { recursive: true });
  const server = (user) => ({
    command: 'node',
    args: [path.join(root, 'scripts/postgres/mcp.js'), user, user],
  });
  // The other server belongs to another service. Its name tells.
  fs.writeFileSync(
    path.join(ws, '.kiro/settings/mcp.json'),
    JSON.stringify({ mcpServers: { 'postgres-db': server(name), 'oracle-db': { command: 'none' } } }),
  );
  assert.equal(ferry('schema', 'pull').code, 1, 'a person has to approve first');
  edit(path.join(data, 'approvals.json'), (a) => ({ ...a, dbStructure: true }));
  assert.equal(ferry('schema', 'pull').code, 0);
  const wrote = ferry('schema', 'pull', '--write');
  assert.equal(wrote.code, 0);
  assert.match(ferry('schema', 'pull').out, /in the init schema already/);
  return { out: wrote.out, dir: path.join(ws, 'orders-component-test/db/schema'), ferry };
}
database('sit');
sql('sit', fs.readFileSync(path.join(__dirname, 'sit.sql'), 'utf8'), asUser('sit'));
const first = pull('sit');
console.log(list(first.dir).join('\n'));
assert.ok(!list(first.dir).some((f) => /not_needed|_p1/.test(f)));
assert.doesNotMatch(
  list(first.dir)
    .map((f) => fs.readFileSync(path.join(first.dir, f), 'utf8'))
    .join('\n'),
  /trg_off/,
);
assert.match(first.out, /calc_fee builds SQL at run time and names FEE_WORK/);
assert.equal(first.ferry('schema', 'pull', 'FEE_WORK', '--write').code, 0);
database('fresh');
load('fresh', first.dir);
const second = pull('fresh');
second.ferry('schema', 'pull', 'FEE_WORK', '--write');
assert.deepEqual(list(second.dir), list(first.dir));
const text = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const different = list(first.dir).filter((f) => text(first.dir, f) !== text(second.dir, f));
for (const f of different) console.log(`DIFFERENT ${f}\n${text(first.dir, f)}\n---\n${text(second.dir, f)}`);
assert.deepEqual(different, []);
const fee = sql(
  'fresh',
  `INSERT INTO rates.rate_list VALUES ('gold', 0.1);
INSERT INTO account (id, tier) VALUES (1, 'GOLD');
INSERT INTO customer_order (account_id, symbol, quantity, trade_date) VALUES (1, 'ABC', 1, '2026-01-31');
CALL prc_cancel_order(0);
SELECT 'FEE ' || calc_fee('gold', 15) || ' AUDIT ' || (SELECT created_by FROM order_audit);`,
  asUser('fresh'),
);
assert.match(fee, /FEE 1\.50 AUDIT trigger/);
if (!process.env.KEEP) fs.rmSync(work, { recursive: true, force: true });
console.log('POSTGRES CHECK PASSED');
