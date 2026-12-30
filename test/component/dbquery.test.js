'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { conditions, isSensitive, maskSql, links } = require('../../src/dbquery');

test('[REQ-15] accepts only simple conditions', () => {
  assert.deepEqual(conditions("orders: ID = 5 AND S = 'A;B'; app.ACCOUNT: ID IN (1, 2)"), [
    { table: 'ORDERS', where: "ID = 5 AND S = 'A;B'" },
    { table: 'ACCOUNT', where: 'ID IN (1, 2)' },
  ]);
  for (const bad of [
    'T: ID = 5; DELETE FROM X',
    'T: ID = 5 -- x',
    'T: 1 = 1) OR (1 = 1',
    'T: ID = dbms_random.value',
    'T: ID IN (SELECT 1 FROM sys.x)',
    'ID = 5',
  ])
    assert.throws(() => conditions(bad), /--where/, bad);
});

test('[REQ-15] recognises sensitive columns', () => {
  const pr = { cfg: { sensitiveColumns: ['^FEE$'], publicColumns: ['^SYMBOL_NAME$'] } };
  const sensitive = (name) => isSensitive(pr, { name });
  for (const c of ['FULL_NAME', 'PHONE_NUMBER', 'EMAIL', 'CARD_NO', 'BANK_ACCOUNT_NO', 'NOTE', 'FEE'])
    assert.ok(sensitive(c), c);
  for (const c of ['ID', 'STATUS', 'QUANTITY', 'SYMBOL_NAME', 'CREATED_AT']) assert.ok(!sensitive(c), c);
});

test('[REQ-15] masks in the database and keeps equal values equal', () => {
  assert.match(
    maskSql({ name: 'N', type: 'VARCHAR2(5)' }),
    /SUBSTR\('T' \|\| ORA_HASH\(N\), 1, 5\) END AS N/,
  );
  assert.match(maskSql({ name: 'N', type: 'NUMBER(6, 2)' }), /MOD\(ORA_HASH\(N\), 10000\)/);
  assert.match(maskSql({ name: 'N', type: 'DATE' }), /DATE '1990-01-01'/);
});

test('[REQ-15] links tables by foreign key and marks a guess', () => {
  const column = (name) => ({ name });
  const tables = [
    { name: 'A', pk: ['A_ID'], fks: [], columns: [column('A_ID')] },
    { name: 'B', pk: ['ID'], fks: [{ columns: ['X'], table: 'A' }], columns: [column('ID'), column('X')] },
    { name: 'C', pk: ['ID'], fks: [], columns: [column('ID'), column('A_ID')] },
  ];
  assert.deepEqual(
    links(tables).map((l) => [l.child, l.parent, l.guess]),
    [
      ['B', 'A', false],
      ['C', 'A', true],
    ],
  );
});
