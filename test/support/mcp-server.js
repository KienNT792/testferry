'use strict';
// A database MCP server without a database. It answers the queries of src/catalog.js with the rows of a JSON file.
// Usage: node mcp-server.js <rows.json>. The file may also hold "options": how the server behaves.
const fs = require('fs');
const http = require('http');
const readline = require('readline');

const NAME_AT = {
  OBJECTS: 1,
  SYNONYMS: 1,
  DEPENDENCIES: 1,
  TRIGGERS: 1,
  TABLES: 1,
  COLUMNS: 1,
  DEFAULTS: 1,
  CONSTRAINTS: 1,
  KEYS: 1,
  KEY_COLUMNS: 1,
  CHECKS: 0,
  INDEXES: 1,
  EXPRESSIONS: 0,
  SEQUENCES: 1,
  VIEWS: 1,
};
function rowsOf(data, sql) {
  const kind = /AS TF_(\w+)/.exec(sql)[1];
  if (kind === 'SESSION') return [[data.session || 'APP', 'ok']];
  if (kind === 'SOURCE') {
    const [, owner, name, type] = /OWNER = '([^']+)' AND NAME = '([^']+)' AND TYPE = '([^']+)'/.exec(sql);
    const text = (data.SOURCE || {})[`${owner}.${name}.${type}`] || '';
    return (text.match(/[^\n]*\n|[^\n]+$/g) || []).map((l) => [l]);
  }
  const names = new Set([...sql.matchAll(/'([\w$#]+)'/g)].map((m) => m[1]));
  // The first field of checks and expressions is the name of the table, only for this filter.
  return (data[kind] || [])
    .filter((r) => names.has(r[NAME_AT[kind]]))
    .map((r) => (['CHECKS', 'EXPRESSIONS'].includes(kind) ? r.slice(1) : r));
}
// Texts of the type LONG come as XML, like from DBMS_XMLGEN.
const XML = {
  DEFAULTS: ['OWNER', 'TABLE_NAME', 'COLUMN_NAME', 'DATA_DEFAULT'],
  CHECKS: ['OWNER', 'CONSTRAINT_NAME', 'SEARCH_CONDITION'],
  EXPRESSIONS: ['TABLE_OWNER', 'INDEX_NAME', 'COLUMN_POSITION', 'COLUMN_EXPRESSION'],
  VIEWS: ['OWNER', 'VIEW_NAME', 'TEXT'],
};
const escape = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function toXml(columns, rows) {
  if (!rows.length) return [];
  const row = (r) => `<ROW>\n${columns.map((c, i) => `  <${c}>${escape(r[i])}</${c}>`).join('\n')}\n </ROW>`;
  return [[`<?xml version="1.0"?>\n<ROWSET>\n ${rows.map(row).join('\n ')}\n</ROWSET>\n`]];
}
function query(data, sql) {
  const o = data.options || {};
  if (o.error) return o.error;
  const kind = /AS TF_(\w+)/.exec(sql)[1];
  const rows = XML[kind] ? toXml(XML[kind], rowsOf(data, sql)) : rowsOf(data, sql);
  const pieces = rows.flatMap((r, i) => {
    const text = r.join('\x1f');
    const n = Math.ceil(text.length / 450);
    return Array.from({ length: n }, (_, p) => [
      i + 1,
      p + 1,
      n,
      Buffer.from(text.slice(p * 450, p * 450 + 450))
        .toString('hex')
        .toUpperCase(),
    ]);
  });
  const [, a, b] = /BETWEEN (\d+) AND (\d+)/.exec(sql).map(Number);
  const lines = pieces
    .map((p, i) => [i + 1, pieces.length, ...p])
    .slice(a - 1, b)
    .slice(0, o.rows || Infinity)
    .map((p) => ({ VALUE: `TF.${p.join('.')}.` }));
  const text = o.table
    ? `| VALUE |\n| --- |\n${lines.map((l) => `| ${l.VALUE} |`).join('\n')}`
    : JSON.stringify(lines, null, 1);
  return o.cut ? text.slice(0, o.cut) : text;
}
function answer(data, m) {
  const o = data.options || {};
  const tools = o.tools || [
    {
      name: 'run_select',
      inputSchema: {
        type: 'object',
        properties: { sql: { type: 'string' }, maxRows: { type: 'integer', maximum: 700 } },
        required: ['sql'],
      },
    },
    { name: 'insert_row', inputSchema: { type: 'object', properties: { sql: { type: 'string' } } } },
  ];
  if (m.method === 'initialize')
    return { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake', version: '1' } };
  if (m.method === 'tools/list') return { tools };
  if (o.log) fs.appendFileSync(o.log, `${JSON.stringify(m.params)}\n`);
  const a = m.params.arguments;
  if (!(a.sql || a.statement)) return { content: [{ type: 'text', text: 'connected' }] };
  const text = query(data, a.sql || a.statement);
  return { content: [{ type: 'text', text }], isError: Boolean(o.error && o.isError) };
}
const reply = (data, l) => {
  const m = JSON.parse(l);
  return m.id === undefined ? '' : JSON.stringify({ jsonrpc: '2.0', id: m.id, result: answer(data, m) });
};

if (require.main === module) {
  const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const o = data.options || {};
  if (o.crash) {
    console.error('login failed for app, password="hunter22"');
    process.exit(3);
  }
  console.log('listening, this line is no JSON');
  console.log('{"jsonrpc":"2.0","id":"p1","method":"ping"}');
  console.log('{"jsonrpc":"2.0","id":"p2","method":"roots/list"}');
  readline.createInterface({ input: process.stdin }).on('line', (l) => {
    const m = JSON.parse(l);
    if (!m.method) return;
    const r = reply(data, l);
    if (r) console.log(r);
  });
}
// The same over HTTP, with a stream of events as the answer.
const serve = (data) =>
  http
    .createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        if (req.headers.authorization !== 'Bearer from-the-environment') return res.writeHead(401).end();
        const r = reply(data, body);
        if (!r) return res.writeHead(202).end();
        if (/"initialize"/.test(body))
          return res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' }).end(r);
        if (req.headers['mcp-session-id'] !== 's1') return res.writeHead(400).end();
        return res
          .writeHead(200, { 'content-type': 'text/event-stream' })
          .end(`event: message\ndata: {"jsonrpc":"2.0","method":"note"}\n\nevent: message\ndata: ${r}\n\n`);
      });
    })
    .listen(0, '127.0.0.1');
module.exports = { serve };
