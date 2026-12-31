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
  DEFAULT_COLUMNS: 1,
  CHECK_TEXTS: 0,
  EXPRESSION_PLACES: 3,
  VIEW_NAMES: 1,
  DELETE_RULES: 3,
};
// The rows of a recording of PostgreSQL. Names stand in quotes, numbers of objects do not.
function recorded(data, kind, sql) {
  const all = data[kind] || [];
  if (kind === 'SESSION') return all;
  const list = [...sql.matchAll(/\bIN \(((?:'[^']*'|\d+)(?:, (?:'[^']*'|\d+))*)\)/g)].map((m) =>
    m[1].split(', '),
  );
  const ids = new Set(list.flat().filter((x) => /^\d/.test(x)));
  const names = new Set(list.pop().map((x) => x.replace(/'/g, '')));
  const at = { RELATIONS: 3, ROUTINES: 3, TYPES: 3 }[kind] || 0;
  return all.filter((r) => (ids.size ? ids.has(r[at]) : names.has(r[1].toUpperCase())));
}
function rowsOf(data, sql) {
  const kind = /AS TF_(\w+)/.exec(sql)[1];
  if (data.postgres) return recorded(data, kind, sql);
  if (kind === 'SESSION') return [[data.session || 'APP', 'ok']];
  if (kind === 'SOURCE') {
    const [, owner, name, type] = /OWNER = '([^']+)' AND NAME = '([^']+)' AND TYPE = '([^']+)'/.exec(sql);
    const text = (data.SOURCE || {})[`${owner}.${name}.${type}`] || '';
    return (text.match(/[^\n]*\n|[^\n]+$/g) || []).map((l) => [l]);
  }
  const names = new Set([...sql.matchAll(/'([\w$#]+)'/g)].map((m) => m[1]));
  // The first field of checks and expressions is the name of the table, only for this filter.
  if (kind === 'VIEW_TEXT') {
    const [, owner, name] = /OWNER = '([^']+)' AND VIEW_NAME = '([^']+)'/.exec(sql);
    return data.VIEWS.filter((r) => r[0] === owner && r[1] === name).map((r) => [r[2]]);
  }
  return ((derived[kind] ? derived[kind](data) : data[kind]) || [])
    .filter((r) => names.has(r[NAME_AT[kind]]))
    .map((r) => (['CHECKS', 'EXPRESSIONS', 'CHECK_TEXTS'].includes(kind) ? r.slice(1) : r));
}
// Texts of the type LONG come as XML, like from DBMS_XMLGEN.
const derived = {
  // What the dictionary shows without texts of the type LONG.
  DEFAULT_COLUMNS: (d) => d.DEFAULTS.map((r) => [...r.slice(0, 3), /ISEQ/.test(r[3]) ? 'YES' : 'NO']),
  CHECK_TEXTS: (d) => d.CHECKS,
  EXPRESSION_PLACES: (d) =>
    d.EXPRESSIONS.map(([table, owner, index, position]) => [owner, index, position, table]),
  VIEW_NAMES: (d) => d.VIEWS.map(([owner, name, text]) => [owner, name, String(text.length)]),
  DELETE_RULES: (d) =>
    (d.CONSTRAINTS || []).filter((r) => r[7] !== 'NO ACTION').map((r) => [r[0], r[2], r[7], r[1]]),
};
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
  const rows = XML[kind] && !data.postgres ? toXml(XML[kind], rowsOf(data, sql)) : rowsOf(data, sql);
  const pieces = rows.flatMap((r, i) => {
    const text = r.join('\x1f');
    const n = Math.max(1, Math.ceil(text.length / 450));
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
    ...(data.DDL
      ? [
          {
            name: 'get_ddl',
            inputSchema: {
              type: 'object',
              properties: {
                object_type: { type: 'string', enum: ['TABLE', 'VIEW'] },
                object_name: { type: 'string' },
                owner: { type: 'string' },
              },
            },
          },
        ]
      : []),
    { name: 'insert_row', inputSchema: { type: 'object', properties: { sql: { type: 'string' } } } },
  ];
  if (m.method === 'initialize')
    return { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake', version: '1' } };
  if (m.method === 'tools/list') return { tools };
  if (o.log) fs.appendFileSync(o.log, `${JSON.stringify(m.params)}\n`);
  const a = m.params.arguments;
  if (m.params.name === 'get_ddl') {
    const ddl = (data.DDL || {})[`${a.object_type} ${a.owner}.${a.object_name}`];
    return {
      content: [{ type: 'text', text: ddl ? JSON.stringify({ success: true, ddl }) : 'not found' }],
      isError: !ddl,
    };
  }
  if (!(a.sql || a.statement)) return { content: [{ type: 'text', text: 'connected' }] };
  // Like servers that look for words in a query. "old" is an Oracle without the newer columns.
  const blocked = new RegExp(o.block || '$^', 'i').exec(a.sql || a.statement);
  if (blocked)
    return { content: [{ type: 'text', text: `Blocked keyword: ${blocked[0]}` }], isError: !o.quiet };
  if (o.old && /_VC\b/.test(a.sql))
    return { content: [{ type: 'text', text: 'ORA-00904: invalid identifier' }], isError: true };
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
