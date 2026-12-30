'use strict';
// Prints a SQL*Plus script that proves the generated SQL on a real Oracle database: the init schema, the
// generated test data twice, and the masked queries of dbquery. The CI pipes it into a container.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { csvRows } = require('../src/check');

const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testferry-oracle-'));
fs.cpSync(path.join(root, 'examples/orders-workspace'), dir, { recursive: true });
const data = (f) => path.join(dir, 'testferry-projects/orders', f);
const tests = (f) => fs.readFileSync(path.join(dir, 'orders-component-test', f), 'utf8');
const run = (...args) => {
  const r = spawnSync(process.execPath, [path.join(root, 'bin/testferry.js'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, TESTFERRY_WORKSPACE: dir },
  });
  if (r.status) throw new Error(r.stdout + r.stderr);
};
fs.writeFileSync(data('approvals.json'), JSON.stringify({ templates: true, dbTables: ['*'] }));
run('prep', 'GET /api/v1/orders/{id}');
run('dbquery', 'OrderGet', '--where', 'CUSTOMER_ORDER: ID = 5');

const seed = csvRows(tests('src/test/resources/data/OrderCreate.csv'), ',')
  .rows.slice(1)
  .flatMap((r) => r.slice(1))
  .filter(Boolean)
  .map((s) => `${s};`)
  .join('\n');
console.log(`SET DEFINE OFF
SET SQLBLANKLINES ON
SET SERVEROUTPUT ON
WHENEVER OSERROR EXIT FAILURE
WHENEVER SQLERROR EXIT FAILURE ROLLBACK
${tests('docker/init.sql')}
${seed}
${seed}
-- The shared database has a column that the init schema lacks. dbquery reads the shared database.
ALTER TABLE CUSTOMER_ORDER ADD (CHANNEL VARCHAR2(5) DEFAULT 'WEB');
UPDATE ACCOUNT SET OWNER_NAME = 'Jane Roe', PHONE_NUMBER = '5550100' WHERE ID = 1;
INSERT INTO CUSTOMER_ORDER (ID, ACCOUNT_ID, SYMBOL, QUANTITY, TRADE_DATE) VALUES (5, 1, 'ABC', 1, DATE '2026-01-31');
${fs.readFileSync(data('work/OrderGet.query.sql'), 'utf8')}
DECLARE
  N NUMBER;
BEGIN
  SELECT COUNT(*) INTO N FROM USER_ERRORS;
  IF N > 0 THEN RAISE_APPLICATION_ERROR(-20001, 'The init schema has compile errors'); END IF;
  SELECT PKG_FEE.CALC_FEE(TIER, 15) INTO N FROM ACCOUNT WHERE ID = 1;
  IF N <> 1.5 THEN RAISE_APPLICATION_ERROR(-20002, 'Wrong fee: ' || N); END IF;
  DBMS_OUTPUT.PUT_LINE('ORACLE CHECK PASSED');
END;
/
EXIT SUCCESS`);
fs.rmSync(dir, { recursive: true, force: true });
