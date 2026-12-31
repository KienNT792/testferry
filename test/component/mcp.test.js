'use strict';
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, chooseTool, rowLimit, expand } = require('../../src/mcp');
const { Catalog } = require('../../src/catalog');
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
