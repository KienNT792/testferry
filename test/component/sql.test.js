'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sqlTables, parseSql, Schema, verdict } = require('../../src/sql');

test('[REQ-02] finds the tables of a query, without WITH names, strings and comments', () => {
  const cases = [
    ['SELECT * FROM a JOIN b ON 1 = 1 LEFT JOIN c x ON 1 = 1', ['A', 'B', 'C']],
    ["SELECT * FROM a, b y, app.c WHERE t = 'FROM z' -- FROM no", ['A', 'B', 'C']],
    ['WITH x AS (SELECT 1 FROM a), y AS (SELECT 2 FROM x) SELECT * FROM y', ['A']],
    ['SELECT * FROM a FOR UPDATE OF n', ['A']],
    ['MERGE INTO m USING dual ON (1 = 1)', ['M']],
    ['SELECT n INTO v FROM q', ['Q']],
    ['UPDATE a SET n = 1 /* FROM b */', ['A']],
  ];
  for (const [sql, tables] of cases) assert.deepEqual(sqlTables(sql), tables, sql);
});

test('[REQ-03] reads tables with keys, defaults and quoted names', () => {
  const objects = parseSql(
    `CREATE TABLE A (
       X NUMBER GENERATED ALWAYS AS IDENTITY,
       Y VARCHAR2(3) DEFAULT q'[a,)']' NOT NULL, -- comment, with comma
       Z DATE NOT NULL,
       CONSTRAINT P PRIMARY KEY (X, Z));
     CREATE GLOBAL TEMPORARY TABLE T (I INTEGER) ON COMMIT DELETE ROWS;
     create or replace editionable function "S"."F1" return number is begin return 1; end;
/
     CREATE OR REPLACE FORCE VIEW V1 AS SELECT * FROM A;
     CREATE UNIQUE INDEX I1 ON A (Y);
     ALTER TABLE A ADD (W CHAR(1), CONSTRAINT F FOREIGN KEY (W) REFERENCES B (ID));`,
    'x.sql',
  );
  assert.deepEqual(
    objects.map((o) => `${o.kind} ${o.name}`),
    ['TABLE A', 'TABLE T', 'FUNCTION F1', 'VIEW V1', 'INDEX I1'],
  );
  const [a] = objects;
  assert.deepEqual(a.pk, ['X', 'Z']);
  assert.deepEqual(
    a.columns.map((c) => [c.name, c.type, c.notNull, c.auto]),
    [
      ['X', 'NUMBER', false, true],
      ['Y', 'VARCHAR2(3)', true, true],
      ['Z', 'DATE', true, false],
      ['W', 'CHAR(1)', false, false],
    ],
  );
  assert.deepEqual(a.fks, [{ columns: ['W'], table: 'B' }]);
});

test('[REQ-03] tells a fake routine from a real one', () => {
  const routine = (body) =>
    parseSql(`CREATE OR REPLACE PROCEDURE P(A IN NUMBER) IS BEGIN ${body} END;\n/\n`, 'x')[0];
  const real = routine('UPDATE T SET X = A;');
  const db = new Schema([real]);
  assert.equal(verdict(routine('update t  set x = a;'), db), 'SAME');
  assert.equal(verdict(routine('UPDATE T SET X = 0;'), db), 'DIFFERENT');
  assert.equal(verdict(routine('NULL;'), db), 'FAKE?');
  assert.equal(verdict(routine("EXECUTE IMMEDIATE 'x';"), new Schema([])), 'NOT IN DB');
});
