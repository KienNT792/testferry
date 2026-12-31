'use strict';
// A database MCP server for tests: it runs each query with SQL*Plus in the Oracle container of the CI.
// Usage: node scripts/sqlplus-mcp.js <container> <user/password@service>
const { spawnSync } = require('child_process');
const readline = require('readline');

const [container, login, mode] = process.argv.slice(2);
// Like some real servers: no packages in a query, but a tool that returns DDL.
const careful = mode === 'careful';
function sqlplus(sql) {
  const input = `SET PAGESIZE 0 LINESIZE 32767 TRIMOUT ON FEEDBACK OFF DEFINE OFF SQLBLANKLINES ON\n${sql.replace(/', '/g, "',\n'")}\n;\nEXIT\n`;
  const r = spawnSync('docker', ['exec', '-i', container, 'sqlplus', '-S', '-L', login], {
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  return r.stdout + r.stderr;
}
const tool = {
  name: 'execute_query',
  description: 'Runs one SELECT',
  inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
};
const ddlTool = {
  name: 'get_ddl',
  description: 'Returns the CREATE statement of an object, for a table with its indexes',
  inputSchema: {
    type: 'object',
    properties: {
      object_type: { type: 'string' },
      object_name: { type: 'string' },
      owner: { type: 'string' },
    },
    required: ['object_type', 'object_name'],
  },
};
function ddl({ object_type: type, object_name: name, owner }) {
  const get = (f, t) => `SELECT DBMS_METADATA.${f}('${t}', '${name}', '${owner}') FROM DUAL`;
  const head =
    "SET LONG 10000000 LONGCHUNKSIZE 32000\nEXEC DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'SQLTERMINATOR', TRUE)\n";
  return (
    sqlplus(head + get('GET_DDL', type)) +
    (type === 'TABLE'
      ? sqlplus(head + get('GET_DEPENDENT_DDL', 'INDEX')).replace(/^(ORA|ERROR|Help)[\s\S]*/m, '')
      : '')
  );
}
const answer = {
  initialize: () => ({
    protocolVersion: '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: 'sqlplus', version: '1' },
  }),
  'tools/list': () => ({ tools: careful ? [tool, ddlTool] : [tool] }),
  'tools/call': ({ name, arguments: a }) => {
    if (name === 'get_ddl') return { content: [{ type: 'text', text: JSON.stringify({ ddl: ddl(a) }) }] };
    const refused = careful && /\bDBMS_\w+/.exec(a.query);
    if (refused)
      return { content: [{ type: 'text', text: `Blocked keyword: ${refused[0]}` }], isError: true };
    const text = sqlplus(a.query);
    return { content: [{ type: 'text', text }], isError: /^(ORA|SP2)-/m.test(text) };
  },
};
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const f = answer[m.method];
  const body = f ? { result: f(m.params || {}) } : { error: { code: -32601, message: 'unknown method' } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, ...body })}\n`);
});
