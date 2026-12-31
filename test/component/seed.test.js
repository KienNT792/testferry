'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSql, Schema } = require('../../src/sql');
const { sqlValue, dml, pairs } = require('../../src/seed');

const schema = new Schema(
  parseSql(
    `CREATE TABLE PARENT (ID NUMBER PRIMARY KEY);
     CREATE TABLE CHILD (ID NUMBER PRIMARY KEY, PARENT_ID NUMBER REFERENCES PARENT);
     CREATE TABLE LOG (TEXT VARCHAR2(10));`,
    'x.sql',
  ),
);

test('[REQ-07] writes each value in the form that its column type needs', () => {
  const cases = [
    [null, 'NUMBER', 'NULL'],
    [1.5, 'NUMBER', '1.5'],
    [7, 'VARCHAR2(5)', "'7'"],
    ["A'B", 'VARCHAR2(5)', "'A''B'"],
    [true, 'NUMBER(1)', '1'],
    [false, 'CHAR(1)', "'N'"],
    ['sql:SYSDATE', 'DATE', 'SYSDATE'],
    ['2026-01-31', 'DATE', "DATE '2026-01-31'"],
    ['2026-01-31 10:00', 'DATE', "TO_DATE('2026-01-31 10:00:00', 'YYYY-MM-DD HH24:MI:SS')"],
    ['2026-01-31T10:00:00.25', 'TIMESTAMP(6)', "TIMESTAMP '2026-01-31 10:00:00.25'"],
    [{ a: 1 }, 'CLOB', '\'{"a":1}\''],
  ];
  for (const [value, type, expected] of cases) assert.equal(sqlValue(value, { type }), expected);
});

test('[REQ-07] inserts parents first and deletes children first', () => {
  const { insert, cleanup } = dml(schema, [
    { table: 'child', row: { id: 2, parent_id: 1 } },
    { table: 'PARENT', row: { ID: 1 } },
    { table: 'LOG', row: { TEXT: 'x' } },
  ]);
  assert.deepEqual(insert, [
    'INSERT INTO PARENT (ID) VALUES (1)',
    'INSERT INTO CHILD (ID, PARENT_ID) VALUES (2, 1)',
    "INSERT INTO LOG (TEXT) VALUES ('x')",
  ]);
  // LOG has no primary key, so its rows cannot be deleted safely.
  assert.deepEqual(cleanup, ['DELETE FROM CHILD WHERE ID = 2', 'DELETE FROM PARENT WHERE ID = 1']);
});

test('[REQ-07] adds shared settings only when they are missing and never deletes them', () => {
  const { insert, cleanup } = dml(schema, [
    { table: 'CHILD', row: { ID: 2, PARENT_ID: 1 } },
    { table: 'PARENT', row: { ID: 1 }, keep: true },
  ]);
  assert.deepEqual(insert, [
    'INSERT INTO PARENT (ID) SELECT 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM PARENT WHERE ID = 1)',
    'INSERT INTO CHILD (ID, PARENT_ID) VALUES (2, 1)',
  ]);
  assert.deepEqual(cleanup, ['DELETE FROM CHILD WHERE ID = 2']);
});

test('[REQ-07] uses "key" for tables without a primary key', () => {
  const rows = (keep) => [{ table: 'LOG', row: { TEXT: "a'b" }, key: ['text'], keep }];
  assert.deepEqual(dml(schema, rows(false)).cleanup, ["DELETE FROM LOG WHERE TEXT = 'a''b'"]);
  assert.deepEqual(dml(schema, rows(true)), {
    insert: [
      "INSERT INTO LOG (TEXT) SELECT 'a''b' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM LOG WHERE TEXT = 'a''b')",
    ],
    cleanup: [],
  });
});

test('[REQ-07] fills the last pair of statements with an empty one', () => {
  assert.deepEqual(pairs(['a', 'b', 'c']), [
    ['a', 'b'],
    ['c', ''],
  ]);
  assert.deepEqual(pairs([]), []);
});
