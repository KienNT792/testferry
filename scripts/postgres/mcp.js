'use strict';
// A database MCP server for tests: it runs each query with psql, in a transaction that can only read.
// Usage: node scripts/postgres/mcp.js <user> <database>. The password and the host come from the variables of psql.
const { spawnSync } = require('child_process');
const readline = require('readline');

const [user, database] = process.argv.slice(2);
function query(sql) {
  const rows = `SELECT COALESCE(JSON_AGG(Q), '[]') FROM (${sql}) Q`;
  const r = spawnSync('psql', ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', database], {
    input: `BEGIN READ ONLY;\n${rows};\nCOMMIT;\n`,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  return { content: [{ type: 'text', text: r.status ? r.stderr : r.stdout }], isError: r.status !== 0 };
}
const tool = {
  name: 'query',
  description: 'Run a read-only SQL query',
  inputSchema: { type: 'object', properties: { sql: { type: 'string' } } },
};
const answer = {
  initialize: () => ({
    protocolVersion: '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: 'psql', version: '1' },
  }),
  'tools/list': () => ({ tools: [tool] }),
  'tools/call': ({ arguments: a }) => query(a.sql),
};
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const f = answer[m.method];
  const body = f ? { result: f(m.params || {}) } : { error: { code: -32601, message: 'unknown method' } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, ...body })}\n`);
});
