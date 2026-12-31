'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { writes, judge } = require('../../src/guard');

test('[REQ-16] lets reading statements pass', () => {
  for (const sql of [
    "SELECT * FROM a WHERE x = 'delete; update'",
    '-- insert\nselect 1 from dual;',
    'WITH a AS (SELECT 1 FROM b) SELECT * FROM a',
    '(SELECT 1 FROM a) UNION (SELECT 2 FROM b)',
    'SELECT UPDATED_AT, CREATED_BY FROM a',
    'DESC a',
    'SELECT updated_at, setval FROM a LIMIT 5',
    String.raw`SELECT x::text, E'it\'s; delete' FROM a WHERE b @> '{1}'`,
  ])
    assert.equal(writes(sql, true), null, sql);
});

test('[REQ-16] blocks everything that can change data', () => {
  for (const sql of [
    'UPDATE a SET x = 1',
    '/* select */ insert into a values (1)',
    'select 1 from a; delete from a',
    'SELECT * FROM a FOR  UPDATE',
    'select seq.nextval from dual',
    'BEGIN p; END;',
    '{call p()}',
    '@x.sql',
    'WITH FUNCTION f RETURN NUMBER IS BEGIN RETURN 1; END; SELECT f FROM dual',
    'select dbms_lock.sleep(1) from dual',
    'merge into a using b on (1 = 1)',
    'commit',
    'truncate table a',
    '(update a set b = 1)',
    'foo',
    // PostgreSQL
    'WITH x AS (DELETE FROM a RETURNING *) SELECT * FROM x',
    'WITH x AS MATERIALIZED (update a set b = 1 returning b) SELECT * FROM x',
    "SELECT setval('s', 1)",
    "SELECT nextval('s')",
    'SELECT pg_terminate_backend(1)',
    "SELECT * FROM dblink('x', 'delete from a')",
    'SELECT * FROM a FOR NO KEY UPDATE',
    'DO $$ BEGIN DELETE FROM a; END $$',
    "COPY a FROM '/etc/passwd'",
    // Marks and nested comments that would hide the second statement.
    "SELECT $$ ' $$; DELETE FROM a; SELECT $$ ' $$",
    "SELECT $x$ ' $x$; DELETE FROM a; SELECT ''",
    "SELECT 1 /* /* */ ' */; DELETE FROM a; --'",
  ])
    assert.ok(writes(sql, true), sql);
});

test('[REQ-16] blocks a call that it cannot read', () => {
  const call = (tool_input, tool_name = 'mcp_db_run') => judge(JSON.stringify({ tool_name, tool_input }));
  assert.equal(call({ sql: 'select 1 from dual' }), null);
  assert.equal(call({ table: 'ACCOUNT', schema: 'APP' }), null);
  assert.match(call({ statements: ['select 1 from a', 'drop table a'] }), /DROP/);
  assert.match(call({ table: 'A', values: { x: 1 } }, 'mcp_db_insert_rows'), /changes data/);
  assert.match(call({ table: 'A' }, 'updateRow'), /changes data/);
  assert.match(judge('{"tool_name":"x"}'), /arguments/);
  assert.match(judge('not JSON'), /could not read/);
  assert.match(judge(''), /could not read/);
});
