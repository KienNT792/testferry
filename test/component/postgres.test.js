'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSql, Schema, sqlTables, verdict } = require('../../src/sql');
const { sqlValue, dml } = require('../../src/seed');
const { maskSql } = require('../../src/dbquery');
const { checkSeed } = require('../../src/check');
const { mainDatabase, otherDatabases } = require('../../src/datasources');
const { target } = require('../../src/stack');
const { DIALECTS, quoted, written } = require('../../src/dialect');
const { javaFolder } = require('../support/workspace');

const { oracle, postgres } = DIALECTS;
const parse = (text) => new Schema(parseSql(text, 'x.sql', [], postgres));

test('[REQ-31] reads tables as people, migrations and pg_dump write them', () => {
  const s = parse(`
CREATE TABLE IF NOT EXISTS billing.invoice (
  id bigserial PRIMARY KEY, "userId" uuid NOT NULL, "order" int, names character varying(20)[] NOT NULL,
  at timestamp(3) without time zone DEFAULT now(), state billing.state DEFAULT 'NEW'::billing.state NOT NULL,
  total numeric(10,2) GENERATED ALWAYS AS (1 + (2)) STORED, note text COLLATE "C",
  EXCLUDE USING gist (id WITH =), LIKE other INCLUDING ALL, CHECK (id > 0)
);
CREATE UNLOGGED TABLE part PARTITION OF billing.invoice FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
CREATE TABLE line (id int, invoice_id bigint, old int);
ALTER TABLE ONLY public.line ADD CONSTRAINT pk PRIMARY KEY (id), ADD COLUMN IF NOT EXISTS code varchar(5) NOT NULL;
ALTER TABLE line ADD CONSTRAINT fk FOREIGN KEY (invoice_id) REFERENCES billing.invoice(id) ON DELETE CASCADE;
ALTER TABLE line ALTER COLUMN id SET DEFAULT nextval('s'::regclass), ALTER invoice_id SET NOT NULL, DROP COLUMN old;
ALTER TABLE line ALTER COLUMN code TYPE text USING code::text, ALTER code DROP NOT NULL;
ALTER TABLE line ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (START WITH 5);
ALTER TABLE line ALTER COLUMN gone DROP DEFAULT;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ux ON line (code);`);
  const invoice = s.table('INVOICE');
  assert.equal(invoice.sql, 'billing.invoice');
  assert.deepEqual(
    invoice.columns.map((c) => [c.sql, c.type, c.notNull, c.auto, c.computed]),
    [
      ['id', 'BIGSERIAL', true, true, false],
      ['"userId"', 'UUID', true, false, false],
      ['"order"', 'INT', false, false, false],
      ['names', 'CHARACTER VARYING(20)[]', true, false, false],
      ['at', 'TIMESTAMP(3) WITHOUT TIME ZONE', false, true, false],
      ['state', 'BILLING.STATE', true, true, false],
      ['total', 'NUMERIC(10,2)', false, true, true],
      ['note', 'TEXT', false, false, false],
    ],
  );
  assert.deepEqual(s.table('PART').columns, []);
  const line = s.table('LINE');
  assert.deepEqual(
    line.columns.map((c) => [c.name, c.type, c.notNull, c.auto, Boolean(c.always)]),
    [
      ['ID', 'INT', false, true, true],
      ['INVOICE_ID', 'BIGINT', true, false, false],
      ['CODE', 'TEXT', false, false, false],
    ],
  );
  assert.deepEqual([line.pk, line.fks], [['ID'], [{ columns: ['INVOICE_ID'], table: 'INVOICE' }]]);
});

test('[REQ-31] finds the end of a routine and the tables in its body', () => {
  const s = parse(`
CREATE FUNCTION a() RETURNS int LANGUAGE plpgsql AS $$
BEGIN -- it's a comment; with a quote
  CREATE TABLE inside (id int);
  RETURN (SELECT n FROM fees WHERE t = E'a\\'; b' AND x IS DISTINCT FROM y AND extract(day FROM d) > 1);
END $$;
CREATE PROCEDURE b() LANGUAGE sql BEGIN ATOMIC
  UPDATE orders SET x = 1;
  DELETE FROM lines;
END;
CREATE FUNCTION c() RETURNS int LANGUAGE sql AS $x$ SELECT count(*) FROM generate_series(1, 5) $x$;
CREATE TABLE after (id int);`);
  assert.deepEqual(
    s.objects.map((o) => o.name),
    ['A', 'B', 'C', 'AFTER'],
  );
  assert.deepEqual(sqlTables(s.find('A').text), ['FEES']);
  assert.deepEqual(sqlTables(s.find('B').text), ['ORDERS', 'LINES']);
  assert.deepEqual(sqlTables(s.find('C').text), []);
  const other =
    parse(`CREATE OR REPLACE FUNCTION public.a()\n RETURNS integer\n LANGUAGE plpgsql\nAS $function$
BEGIN
  CREATE TABLE inside (id int);
  RETURN (SELECT n FROM fees WHERE t = E'a\\'; b' AND x IS DISTINCT FROM y AND extract(day FROM d) > 1);
END $function$;`);
  assert.equal(verdict(s.find('A'), other), 'SAME');
  assert.equal(verdict(s.find('C'), other), 'FAKE?');
});

test('[REQ-31] writes each value in the form that PostgreSQL needs', () => {
  for (const [value, type, expected] of [
    [null, 'TEXT', 'NULL'],
    [1.5, 'NUMERIC(9, 2)', '1.5'],
    [7, 'CHARACTER VARYING(5)', "'7'"],
    [7, '', '7'],
    [true, 'BOOLEAN', 'TRUE'],
    [0, 'BOOLEAN', 'FALSE'],
    [true, 'INTEGER', '1'],
    [false, 'CHAR(1)', "'N'"],
    [true, 'TEXT', "'true'"],
    ["it's", 'TEXT', "'it''s'"],
    ['sql:now()', 'TIMESTAMP', 'now()'],
    ['2026-01-31 10:00', 'TIMESTAMP(3) WITH TIME ZONE', "'2026-01-31 10:00'"],
    [{ a: "it's" }, 'JSONB', '\'{"a":"it\'\'s"}\''],
    ['{"a":1}', 'JSONB', '\'{"a":1}\''],
    ['plain', 'JSON', '\'"plain"\''],
    [['a', 'b "c" \\', null], 'TEXT[]', '\'{"a","b \\"c\\" \\\\",NULL}\''],
    [[[1, 2], [3]], 'INTEGER[]', "'{{1,2},{3}}'"],
    [{ a: 1 }, 'TEXT', '\'{"a":1}\''],
  ])
    assert.equal(sqlValue(value, { type }, postgres), expected, `${JSON.stringify(value)} ${type}`);
});

test('[REQ-31] uses names with their schema and quotes only where they are needed', () => {
  const s = parse(
    'CREATE TABLE billing."User Data" (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "userId" int, "user" int);',
  );
  const row = { ID: 1, userId: 2, USER: 3 };
  assert.deepEqual(dml(s, [{ table: 'User Data', row }], postgres), {
    insert: [
      'INSERT INTO billing."User Data" (id, "userId", "user") OVERRIDING SYSTEM VALUE VALUES (1, 2, 3)',
    ],
    cleanup: ['DELETE FROM billing."User Data" WHERE id = 1'],
  });
  assert.deepEqual(dml(s, [{ table: 'User Data', row, keep: true }], postgres).insert, [
    'INSERT INTO billing."User Data" (id, "userId", "user") OVERRIDING SYSTEM VALUE SELECT 1, 2, 3 WHERE NOT EXISTS (SELECT 1 FROM billing."User Data" WHERE id = 1)',
  ]);
  assert.equal(quoted(postgres, 'a"b'), '"a""b"');
  assert.equal(written(oracle, 'app."DATE"'), 'APP."DATE"');
});

test('[REQ-31] checks rows against the types of PostgreSQL', () => {
  const s = parse(
    'CREATE TABLE t (id uuid PRIMARY KEY, ok boolean, n bigint, code character varying(3), tags varchar(2)[], sum int GENERATED ALWAYS AS (n * 2) STORED);',
  );
  const errors = [];
  const row = { ID: 'x', OK: 'maybe', N: 'many', CODE: 'long', TAGS: ['longer'], SUM: 4 };
  const spec = { shared: { seed: [{ table: 'T', row }] }, cases: [] };
  checkSeed(
    { init: s },
    spec,
    (e) => errors.push(e),
    () => {},
  );
  for (const re of [
    /ID needs a UUID/,
    /OK needs true or false/,
    /N needs a number/,
    /CODE is longer than 3/,
    /SUM is computed/,
  ])
    assert.ok(
      errors.some((e) => re.test(e)),
      `${re} in ${errors.join('; ')}`,
    );
  assert.equal(errors.length, 5, errors.join('; '));
});

test('[REQ-15] masks values in PostgreSQL', () => {
  const mask = (type, sql) => maskSql({ name: 'N', type, sql }, postgres);
  assert.match(mask('TEXT', '"n N"'), /ABS\(HASHTEXT\("n N"::text\)::bigint\), 1, 11\) END AS "n N"$/);
  assert.match(mask('NUMERIC(6, 2)', 'n'), /MOD\(ABS\(HASHTEXT\(n::text\)::bigint\), 10000\)/);
  assert.equal(mask('UUID', 'n'), 'NULL AS n');
});

test('[REQ-31] sees which database a service uses', (t) => {
  const java = (settings, pom = '') => ({
    settings: new Map(Object.entries(settings)),
    dir: javaFolder(t, { 'pom.xml': pom }),
  });
  const pg = { 'spring.datasource.url': 'jdbc:postgresql://db/x' };
  const ora = { 'oracle.datasource.url': 'jdbc:oracle:thin:@db:1521/x' };
  assert.equal(mainDatabase(java(pg)), 'postgres');
  assert.equal(mainDatabase(java({ 'spring.r2dbc.url': 'r2dbc:postgresql://db/x' })), 'postgres');
  assert.equal(mainDatabase(java({}, '<groupId>org.postgresql</groupId>')), 'postgres');
  assert.equal(mainDatabase(java({})), 'oracle');
  const both = java({ ...pg, ...ora });
  assert.equal(mainDatabase(both), 'oracle');
  assert.deepEqual(otherDatabases(both, oracle).kinds, ['PostgreSQL']);
  assert.deepEqual(otherDatabases(both, postgres).kinds, ['Oracle']);
  assert.ok(otherDatabases(both, postgres).owns('oracle.datasource.username'));
});

test('[REQ-31] leads addresses to the PostgreSQL of the release', () => {
  const s = { dbKind: 'postgres', parts: {} };
  const url = 'jdbc:postgresql://{database}:5432/{dbService}';
  assert.equal(
    target('spring.datasource.url', 'jdbc:postgresql://sit/x?ssl=true&currentSchema=shop', s),
    `${url}?currentSchema=shop`,
  );
  assert.equal(target('DB_URL', '', s), url);
  assert.equal(target('spring.r2dbc.url', 'r2dbc:postgresql://sit/x', s), url.replace('jdbc', 'r2dbc'));
  assert.equal(target('other.url', 'jdbc:oracle:thin:@x', s), null);
  assert.equal(target('PG_PORT', '', s), '5432');
  assert.equal(target('DB_NAME', '', s), '{dbService}');
});
