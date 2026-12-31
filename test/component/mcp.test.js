'use strict';
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, chooseTool, chooseDdl, ddlText, rowLimit, expand } = require('../../src/mcp');
const { Catalog } = require('../../src/catalog');
const { readDdl } = require('../../src/ddl');
const { javaFolder } = require('../support/workspace');
const { serve } = require('../support/mcp-server');

const SERVER = path.join(__dirname, '../support/mcp-server.js');
const objects = [
  ['APP', 'T_ONE', 'TABLE', 'VALID'],
  ['APP', 'T_TWO', 'TABLE', 'VALID'],
  ['APP', 'T_THREE', 'VIEW', 'x'.repeat(1000) + ' ä \u20ac "q" | ~ \\n'],
];
async function open(t, data, wanted) {
  const dir = javaFolder(t, { 'rows.json': JSON.stringify(data) });
  const c = await connect(
    { command: process.execPath, args: [SERVER, path.join(dir, 'rows.json')] },
    'db',
    wanted,
  );
  t.after(() => c.close());
  return c;
}

test('[REQ-28] chooses the tool that reads, and never one that writes', () => {
  const tool = (name, properties = { sql: { type: 'string' } }, required = []) => ({
    name,
    inputSchema: { properties, required },
  });
  const cases = [
    [[tool('insert'), tool('select')], undefined, ['select', 'sql']],
    [
      [tool('executeUpdate'), tool('run', { statement: { type: 'string' } })],
      undefined,
      ['run', 'statement'],
    ],
    [[tool('execute'), tool('read_query', { query: {} })], undefined, ['read_query', 'query']],
    [[tool('a'), tool('b')], { name: 'b' }, ['b', 'sql']],
    [[tool('a', { text1: {} })], { name: 'a', sql: 'text1' }, ['a', 'text1']],
    [
      [tool('query', { sql: {}, connection: {} }, ['sql', 'connection'])],
      { args: { connection: 'SIT' } },
      ['query', 'sql'],
    ],
  ];
  for (const [tools, wanted, expected] of cases) {
    const r = chooseTool(tools, wanted);
    assert.deepEqual([r.tool.name, r.sql], expected);
  }
  const wrong = [
    [[], undefined, /cannot tell which tool.*"dbTool"/],
    [[tool('a'), tool('b')], undefined, /cannot tell/],
    [[tool('update_row')], undefined, /cannot tell/],
    [[tool('query', { sql: {}, connection: {} }, ['connection'])], undefined, /also needs connection/],
    [[tool('a')], { name: 'c' }, /no tool c\. Tools: a/],
    [[tool('a', { x: {} })], { name: 'a' }, /Which argument/],
  ];
  for (const [tools, wanted, message] of wrong) assert.throws(() => chooseTool(tools, wanted), message);
  assert.deepEqual(rowLimit(tool('a', { sql: {}, max_rows: { type: 'integer' } })), { max_rows: 1000 });
  assert.deepEqual(rowLimit(tool('a', { limit: { maximum: 50 } })), { limit: 50 });
  process.env.TF_TEST_VALUE = 'x';
  assert.equal(expand('${TF_TEST_VALUE}/${env:TF_TEST_VALUE}/${TF_TEST_OTHER}'), 'x/x/${TF_TEST_OTHER}');
});

test('[REQ-28] gets the same rows from servers that print, limit and cut in different ways', async (t) => {
  for (const options of [{}, { rows: 1 }, { rows: 2, table: true }, { cut: 2600 }]) {
    const catalog = new Catalog(await open(t, { OBJECTS: objects, options }));
    assert.equal(await catalog.session(), 'APP');
    assert.deepEqual(await catalog.objects(['T_ONE', 'T_TWO', 'T_THREE']), objects, JSON.stringify(options));
    assert.deepEqual(await catalog.objects(['T_ONE', "X' OR 1=1"]), [objects[0]]);
    assert.deepEqual(await catalog.objects(['NONE']), []);
  }
});

test('[REQ-28] names the reason when the server does not work', async (t) => {
  await assert.rejects(
    open(t, { options: { crash: true } }),
    (e) => /server stopped \(3\).*login failed/.test(e.message) && !/hunter22/.test(e.message),
  );
  await assert.rejects(connect({ command: 'no-such-program-here' }, 'db'), /MCP server db/);
  await assert.rejects(connect({}, 'db'), /neither "command" nor "url"/);
  const refuse = new Catalog(
    await open(t, { options: { error: 'ORA-00942: table or view does not exist' } }),
  );
  await assert.rejects(refuse.objects(['A']), /database refused a query \(OBJECTS\): ORA-00942/);
  const failing = new Catalog(
    await open(t, { options: { error: 'ORA-01017: invalid username', isError: true } }),
  );
  await assert.rejects(failing.session(), /MCP server db: ORA-01017/);
  const strange = new Catalog(await open(t, { options: { error: '1 row selected' } }));
  await assert.rejects(strange.session(), /cannot read the results/);
  const tiny = new Catalog(await open(t, { OBJECTS: objects, options: { cut: 300 } }));
  await assert.rejects(tiny.objects(['T_THREE']), /cuts long texts/);
});

test('[REQ-28] sends nothing that writes', async (t) => {
  const c = await open(t, {});
  for (const sql of [
    'DELETE FROM A',
    'SELECT DBMS_LOCK.SLEEP(1) FROM DUAL',
    'SELECT 1 FROM A FOR UPDATE',
    'BEGIN NULL; END;',
  ])
    await assert.rejects(c.query(sql), /not read-only/, sql);
});

test('[REQ-28] works over HTTP and opens a named connection first', async (t) => {
  const server = serve({ OBJECTS: objects });
  t.after(() => server.close());
  await new Promise((done) => server.once('listening', done));
  process.env.TF_TEST_TOKEN = 'from-the-environment';
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const headers = { Authorization: 'Bearer ${TF_TEST_TOKEN}' };
  const wanted = { before: [{ name: 'connect', args: { name: 'SIT' } }] };
  const catalog = new Catalog(await connect({ url, headers }, 'db', wanted));
  assert.deepEqual(await catalog.objects(['T_ONE']), [objects[0]]);
  await assert.rejects(connect({ url }, 'db'), /answered 401/);
});

test('[REQ-28] finds the tool that returns DDL and its arguments', () => {
  const tool = (name, ...keys) => ({
    name,
    inputSchema: { properties: Object.fromEntries(keys.map((k) => [k, {}])) },
  });
  const args = (t, wanted, kind = 'TABLE') =>
    chooseDdl([tool('query', 'sql'), tool('execute_ddl', 'sql'), t], wanted).args(kind, 'APP', 'T');
  assert.deepEqual(args(tool('get_ddl', 'object_type', 'object_name')), {
    object_type: 'TABLE',
    object_name: 'T',
  });
  assert.deepEqual(args(tool('getDdl', 'type', 'name', 'schema')), {
    type: 'TABLE',
    name: 'T',
    schema: 'APP',
  });
  assert.deepEqual(args(tool('get_table_ddl', 'table_name', 'owner')), { table_name: 'T', owner: 'APP' });
  assert.equal(args(tool('get_table_ddl', 'table_name', 'owner'), {}, 'VIEW'), null);
  assert.deepEqual(args(tool('x', 'a', 'b'), { name: 'x', type: 'a', object: 'b', args: { c: 1 } }), {
    a: 'TABLE',
    b: 'T',
    c: 1,
  });
  assert.equal(chooseDdl([tool('execute_ddl', 'sql')]), null);
  assert.throws(() => chooseDdl([tool('get_ddl', 'x')]), /"dbDdl".*Arguments: x/);
  assert.equal(ddlText('```sql\nCREATE TABLE A (B NUMBER)\n```').trim(), 'CREATE TABLE A (B NUMBER)');
  assert.equal(ddlText('[{"DDL":"CREATE TABLE A\\n(B NUMBER)"},{"note":"x"}]'), 'CREATE TABLE A\n(B NUMBER)');
});

test('[REQ-28] reads expressions from DDL', () => {
  const d =
    readDdl(`CREATE TABLE "A"."T" ("A" NUMBER DEFAULT (1 + NVL(NULL, 2)) NOT NULL ENABLE, "b" DATE DEFAULT TO_DATE('1 NOT NULL', 'x'),
    C NUMBER DEFAULT -1, D CHAR(1) DEFAULT 'N' CONSTRAINT "CK_D" CHECK (D IN ('Y', 'N')) ENABLE, "DEFAULT_X" NUMBER, E NUMBER AS (C * 2) VIRTUAL) TABLESPACE X;
    ALTER TABLE "A"."T" ADD CONSTRAINT "CK_2" CHECK (A > 0) ENABLE;
    CREATE UNIQUE INDEX "A"."UX" ON "A"."T" (NVL("D", ','), "A" DESC)`);
  assert.deepEqual(
    [...d.defaults],
    [
      ['A', '(1 + NVL(NULL, 2))'],
      ['b', "TO_DATE('1 NOT NULL', 'x')"],
      ['C', '-1'],
      ['D', "'N'"],
      ['E', 'C * 2'],
    ],
  );
  assert.deepEqual(
    [...d.checks],
    [
      ['CK_D', "D IN ('Y', 'N')"],
      ['CK_2', 'A > 0'],
    ],
  );
  assert.deepEqual([...d.indexes], [['UX', [`NVL("D", ',')`, '"A"']]]);
  assert.equal(readDdl('CREATE VIEW V AS SELECT 1 AS X FROM DUAL;').view, 'SELECT 1 AS X FROM DUAL');
  assert.deepEqual([...readDdl('').defaults], []);
});
