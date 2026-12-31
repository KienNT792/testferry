'use strict';
// A database MCP server for tests: it runs each query with SQL*Plus in the Oracle container of the CI.
// Usage: node scripts/sqlplus-mcp.js <container> <user/password@service>
const { spawnSync } = require('child_process');
const readline = require('readline');

const [container, login] = process.argv.slice(2);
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
const answer = {
  initialize: () => ({
    protocolVersion: '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: 'sqlplus', version: '1' },
  }),
  'tools/list': () => ({ tools: [tool] }),
  'tools/call': ({ arguments: a }) => {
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
