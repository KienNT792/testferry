'use strict';
// Records what the invented database "sit" answers, for tests that run without PostgreSQL. Run scripts/postgres/check.js
// first: it creates the database. Then: node scripts/postgres/record.js > test/support/postgres-sit.json
const { spawnSync } = require('child_process');
const { PgCatalog } = require('../../src/pg-catalog');
const { PgPull } = require('../../src/pg-pull');

const rows = {};
class Recorder extends PgCatalog {
  async rows(kind, spec) {
    const out = await super.rows(kind, spec);
    const known = (rows[kind] ||= []);
    for (const r of out) if (!known.some((k) => k.join('\n') === r.join('\n'))) known.push(r);
    return out;
  }
}
const query = async (sql) =>
  spawnSync('psql', ['-X', '-A', '-t', '-q', '-U', 'sit', '-d', 'sit', '-c', sql], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    env: { ...process.env, PGPASSWORD: 'tests' },
  }).stdout;
const names = [
  'ACCOUNT',
  'CUSTOMER_ORDER',
  'ORDER_AUDIT',
  'SEQ_AUDIT',
  'CALC_FEE',
  'PRC_CANCEL_ORDER',
  'FEE_WORK',
];
const project = { cfg: {}, conf: 'config.json' };
const pull = new PgPull(project, new Recorder({ query }));
pull
  .explore(new Map(names.map((n) => [n, 'recorded'])))
  .then(() => pull.sources())
  .then(() => console.log(JSON.stringify({ postgres: true, ...rows })));
