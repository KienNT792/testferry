'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { EXAMPLE, project, readJson, readText, writeJson } = require('../support/workspace');
const { toPostgres } = require('../../scripts/postgres/example');

const SERVER = path.join(__dirname, '../support/mcp-server.js');
const SIT = path.join(__dirname, '../support/postgres-sit.json');
const KIT = {
  versions: Object.fromEntries(
    ['serenity-core', 'serenity-rest-assured', 'serenity-junit5']
      .map((a) => [`net.serenity-bdd:${a}`, '4.2.9'])
      .concat([['org.postgresql:postgresql', '42.7.4']]),
  ),
};
function service(t, options) {
  const w = project(t, options);
  toPostgres(w.dir);
  return w;
}
// Without an init schema, but with the recorded answers of a real PostgreSQL.
function shared(t, change = (d) => d) {
  const w = service(t);
  fs.rmSync(w.tests('docker'), { recursive: true });
  w.edit('config.json', (c) => ({ ...c, initSchema: '?' }));
  w.edit('approvals.json', (a) => ({ ...a, dbStructure: true }));
  writeJson(w.path('rows.json'), change(readJson(SIT)));
  const server = { command: process.execPath, args: [SERVER, w.path('rows.json')] };
  writeJson(w.path('.kiro/settings/mcp.json'), {
    mcpServers: { 'oracle-db': { command: 'none' }, 'postgres-sit': server },
  });
  w.schema = (f) => w.tests('db/schema', f);
  return w;
}

test('[REQ-31] works through a case of a service with PostgreSQL', (t) => {
  const w = service(t);
  const doctor = w.run('doctor');
  assert.match(doctor.out, /ok +database: PostgreSQL$/m);
  assert.match(doctor.out, /init: 4 tables, 1 procedures, 1 functions/);
  assert.match(w.run('schema', 'audit').out, /Routines and views: 2 SAME\nTables that differ: 0/);
  assert.equal(w.run('prep', 'POST /api/v1/orders').code, 0);
  // A plain SELECT calls the function. The schema tells that it is one, and which table stands behind it.
  const packet = readText(w.data('work/OrderCreate.md'));
  assert.match(packet, /\| routine \| CALC_FEE \| IN INIT, same as DB repo/);
  assert.match(packet, /\| table \| FEE_RULE \| IN INIT \| via CALC_FEE/);
  fs.cpSync(
    path.join(EXAMPLE, 'testferry-projects/orders/cases/OrderCreate.json'),
    w.data('cases/OrderCreate.json'),
  );
  const build = w.run('build', 'OrderCreate');
  assert.equal(build.code, 0, build.out);
  const csv = readText(w.tests('src/test/resources/data/OrderCreate.csv'));
  assert.match(csv, /SELECT 'GOLD', 0\.1 WHERE NOT EXISTS/);
  assert.doesNotMatch(csv, /DUAL/);
  w.edit('approvals.json', (a) => ({ ...a, dbTables: ['*'] }));
  const query = w.run('dbquery', 'OrderCreate', '--where', 'ACCOUNT: ID = 1');
  assert.match(query.out, /HASHTEXT\(phone_number::text\)[\s\S]*FROM account\nWHERE ID = 1\nLIMIT 5;/);
  w.edit('config.json', (c) => ({ ...c, dbSchema: 'shop' }));
  assert.match(
    w.run('dbquery', 'OrderCreate', '--where', 'ACCOUNT: ID = 1').out,
    /FROM shop\.customer_order\nWHERE account_id IN \(SELECT id FROM shop\.account WHERE ID = 1\)/,
  );
  w.edit('config.json', (c) => ({ ...c, dbKind: 'mysql' }));
  assert.match(w.run('plan').out, /"dbKind" must be "oracle" or "postgres"/);
});

test('[REQ-31] copies the structure of a shared PostgreSQL', (t) => {
  const w = shared(t);
  const plan = w.run('schema', 'pull');
  assert.equal(plan.code, 0, plan.out);
  assert.match(plan.out, /23 objects with everything they need: 6 FUNCTION, 1 MATERIALIZED VIEW/);
  const r = w.run('schema', 'pull', '--write');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /calc_fee builds SQL at run time and names FEE_WORK/);
  assert.match(r.out, /CUSTOMER_ORDER is partitioned/);
  const master = readText(w.schema('init.sql'));
  assert.match(master, /SET check_function_bodies = false;\n\\ir '00-schemas\/Odd Name\.sql'/);
  const at = (f) => master.indexOf(`'${f}'`);
  for (const [before, after] of [
    ['01-settings/search_path.sql', '10-types/order_status.sql'],
    // A default calls this function. That one takes a row of a table.
    ['25-routines/new_code.sql', '30-tables/region.sql'],
    ['30-tables/account.sql', '70-routines/rate_of.sql'],
    ['60-views/rates.active_rates.sql', '70-routines/rate_of.sql'],
  ])
    assert.ok(at(before) > 0 && at(before) < at(after), `${before} before ${after}`);
  assert.match(readText(w.schema('30-tables/region.sql')), /"Main City" integer,/);
  assert.match(readText(w.schema('30-tables/account.sql')), /CREATE UNIQUE INDEX ux_account_owner/);
  assert.match(readText(w.schema('02-extensions/uuid-ossp.sql')), /"uuid-ossp" WITH SCHEMA rates;/);
  assert.equal(readText(w.schema('70-routines/rate_of.sql')).match(/CREATE OR REPLACE FUNCTION/g).length, 2);
  assert.doesNotMatch(readText(w.schema('90-triggers/customer_order.sql')), /trg_off/);
  // The written files are the init schema now, and nothing is missing.
  assert.match(w.run('schema', 'pull').out, /in the init schema already/);
  assert.match(w.run('schema', 'pull', 'FEE_WORK', '--write').out, /Added 1 files/);
  assert.match(w.run('schema', 'show', 'calc_fee').out, /v_rate numeric;/);
});

test('[REQ-31] explains names that PostgreSQL does not show or shows twice', (t) => {
  const twice = shared(t, (d) => ({
    ...d,
    RELATIONS: d.RELATIONS.flatMap((r) =>
      r[1] === 'account'
        ? [
            ['a', ...r.slice(1)],
            ['b', 'account', 'rel', '1', 'r', ''],
          ]
        : r[1] === 'order_audit'
          ? []
          : [r],
    ),
  }));
  const r = twice.run('schema', 'pull');
  assert.match(r.out, /ACCOUNT exists in several schemas: a, b\. Set "dbSchema"/);
  assert.match(r.out, /not found or not visible: ORDER_AUDIT/);
  assert.match(r.out, /WRITE_AUDIT names ORDER_AUDIT, which testferry does not find/);
  const old = shared(t, (d) => ({ ...d, SESSION: [['ok', 'shop', 'shop', '100023']] }));
  assert.match(old.run('schema', 'pull').out, /needs PostgreSQL 11 or newer/);
  const error = shared(t, (d) => ({
    ...d,
    options: { error: 'ERROR:  permission denied for x', isError: true },
  }));
  assert.match(error.run('schema', 'pull').out, /ERROR: +permission denied for x/);
  writeJson(old.path('.kiro/settings/mcp.json'), { mcpServers: { 'oracle-db': { command: 'none' } } });
  assert.match(old.run('schema', 'pull').out, /No database MCP server found for PostgreSQL/);
});

test('[REQ-31] writes base class, library and setup for PostgreSQL', (t) => {
  const w = service(t);
  w.edit('config.json', (c) => ({ ...c, kit: { ...KIT, package: 'com.example.orders.component' } }));
  const kit = w.run('kit', '--templates', '--write');
  assert.equal(kit.code, 0, kit.out);
  assert.match(kit.out, /add +pom\.xml: dependency org\.postgresql:postgresql 42\.7\.4/);
  assert.doesNotMatch(kit.out, /ojdbc/);
  assert.match(
    readText(w.tests('src/test/java/com/example/orders/component/ComponentTest.java')),
    /"jdbc:postgresql:\/\/localhost:5432\/app"/,
  );

  for (const f of ['helm', 'Dockerfile', 'Jenkinsfile', 'run-tests.sh'])
    fs.rmSync(w.tests(f), { recursive: true });
  const plan = w.run('stack');
  assert.equal(plan.code, 0, plan.out);
  assert.match(plan.out, /PostgreSQL image, for example postgres:16-alpine/);
  assert.doesNotMatch(plan.out, /Oracle/);
  const set = w.run(
    'stack',
    'set',
    ...[
      'cluster.namespace=tests',
      'cluster.eksName=',
      'cluster.eksRegion=',
      'cluster.pullSecret=',
      'cluster.serviceAccount=',
      'service.port=8080',
      'service.health=/health',
      'database.image=postgres:16-alpine',
      'database.service=orders',
      'database.user=app',
      'database.password=invented',
      'database.initFolder=/docker-entrypoint-initdb.d',
      'stubs.image=mountebank:2',
      'stubs.ports=4545',
      'redis.image=redis:7',
      'kafka.image=kafka:3',
      'tests.repository=registry/tests',
      'tests.baseImage=maven:3',
      'jenkins.agent=any',
      'stubs.files=stubs',
      'tests.command=mvn -B test',
      'tests.env.SHARED_URL=',
    ],
  );
  assert.equal(set.code, 0, set.out);
  const wrote = w.run('stack', 'write');
  assert.equal(wrote.code, 0, wrote.out);
  const values = readText(w.tests('helm/orders/values.yaml'));
  assert.match(values, /port: 5432/);
  assert.match(values, /POSTGRES_DB: "\{\{ \.Values\.database\.service \}\}"/);
  assert.match(
    values,
    /DB_URL: "jdbc:postgresql:\/\/\{\{ \.Release\.Name \}\}-database:5432\/.*\?currentSchema=shop"/,
  );
  assert.match(readText(w.tests('ci/load-schema.sh')), /psql -X -q -U "\$POSTGRES_USER"/);
  assert.equal(w.run('cluster').code, 0, w.run('cluster').out);
});
