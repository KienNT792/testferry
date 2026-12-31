'use strict';
const { spawn, spawnSync } = require('child_process');
const { fail } = require('./util');
const { WS } = require('./paths');
const { mask } = require('./project');
const { writes, SQL_KEY, WRITE_TOOL } = require('./guard');
const { version } = require('../package.json');

// A small client for the database MCP server that Kiro uses already. It sends only the queries that testferry
// builds itself, and it checks each of them once more before it leaves. So long source code goes directly from the
// database into files, without passing through an AI model.

const PROTOCOL = '2025-06-18';
const TIMEOUT = 120000;
const WINDOWS = process.platform === 'win32';
// Kiro replaces ${NAME} in its settings with variables of the computer.
const expand = (v) =>
  String(v).replace(/\$\{(?:env:)?(\w+)\}/g, (m, k) => (process.env[k] === undefined ? m : process.env[k]));
// On Windows many servers start through a .cmd file such as npx, which needs a shell and its quotes.
const quote = (v) => (/[\s&|<>^()"]/.test(v) ? `"${v.replace(/"/g, '\\"')}"` : v);

// Requests and answers, one JSON text per line.
function overProcess(server) {
  const args = (server.args || []).map(expand);
  const command = expand(server.command);
  const env = { ...process.env };
  for (const [k, v] of Object.entries(server.env || {})) env[k] = expand(v);
  const child = spawn(WINDOWS ? quote(command) : command, WINDOWS ? args.map(quote) : args, {
    cwd: WS,
    env,
    shell: WINDOWS,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const waiting = new Map();
  let errors = '';
  let rest = '';
  let gone = null;
  const end = (why) => {
    gone = gone || why;
    for (const w of waiting.values()) w.reject(new Error(gone));
    waiting.clear();
  };
  const send = (m) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  child.on('error', (e) => end(`cannot start: ${e.message}`));
  child.on('exit', (code) => end(`the server stopped (${code}). ${lastLine(errors)}`));
  child.stdin.on('error', () => {});
  child.stderr.on('data', (d) => {
    errors = (errors + d).slice(-4000);
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    for (const l of lines) {
      let m;
      try {
        m = JSON.parse(l);
      } catch {
        continue; // Some servers write log lines here.
      }
      if (m.method && m.id !== undefined)
        send(
          m.method === 'ping'
            ? { id: m.id, result: {} }
            : { id: m.id, error: { code: -32601, message: 'unknown' } },
        );
      else if (waiting.has(m.id)) {
        waiting.get(m.id).resolve(m);
        waiting.delete(m.id);
      }
    }
  });
  return {
    request: (m) =>
      new Promise((resolve, reject) => {
        if (gone) return reject(new Error(gone));
        waiting.set(m.id, { resolve, reject });
        return send(m);
      }),
    notify: send,
    close() {
      child.stdin.end();
      // The shell on Windows has children of its own.
      if (WINDOWS && child.pid)
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill();
    },
  };
}
const lastLine = (t) => mask(t.trim().split('\n').pop() || '').slice(0, 300);

// The same over HTTP. A server may answer with JSON or with a stream of events.
function overHttp(server) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  for (const [k, v] of Object.entries(server.headers || {})) headers[k] = expand(v);
  const post = async (m) => {
    const r = await fetch(expand(server.url), {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', ...m }),
    });
    if (r.headers.get('mcp-session-id')) headers['mcp-session-id'] = r.headers.get('mcp-session-id');
    const text = await r.text();
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    return text;
  };
  return {
    async request(m) {
      const text = await post(m);
      const all = /^\s*\{/.test(text)
        ? [text]
        : text.split(/\r?\n\r?\n/).map((e) =>
            e
              .split(/\r?\n/)
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5))
              .join('\n'),
          );
      for (const t of all) {
        try {
          const a = JSON.parse(t);
          if (a.id === m.id) return a;
        } catch {
          continue;
        }
      }
      throw new Error('the server sent no answer');
    },
    notify: post,
    close() {},
  };
}

// The tool that runs a query, and the name of its argument.
function chooseTool(tools, wanted = {}) {
  const texts = (t) =>
    Object.entries((t.inputSchema || {}).properties || {}).filter(
      ([k, v]) => SQL_KEY.test(k) && (!v.type || [].concat(v.type).includes('string')),
    );
  const names = tools.map((t) => t.name).join(', ') || 'none';
  const hint = `Name it in config.json: "dbTool": { "name": "<tool>", "sql": "<argument>", "args": {} }. Tools: ${names}`;
  if (wanted.name) {
    const t =
      tools.find((x) => x.name === wanted.name) ||
      fail(`The MCP server has no tool ${wanted.name}. Tools: ${names}`);
    const sql =
      wanted.sql || (texts(t)[0] || [])[0] || fail(`Which argument of ${t.name} takes the SQL? ${hint}`);
    return { tool: t, sql };
  }
  const able = tools.filter(
    (t) => texts(t).length && !WRITE_TOOL.test(t.name.replace(/([a-z])([A-Z])/g, '$1_$2')),
  );
  const reading = able.filter((t) => /select|query|read/i.test(t.name));
  const list = reading.length ? reading : able;
  if (list.length !== 1) fail(`testferry cannot tell which tool runs a query. ${hint}`);
  const [t] = list;
  const sql = texts(t)[0][0];
  const open = ((t.inputSchema || {}).required || []).filter((k) => k !== sql && !(k in (wanted.args || {})));
  if (open.length) fail(`The tool ${t.name} also needs ${open.join(', ')}. ${hint}`);
  return { tool: t, sql };
}
// A tool that returns the DDL of one object, if the server has one. Some servers refuse the queries that would read it.
function chooseDdl(tools, wanted = {}) {
  const props = (t) => (t.inputSchema || {}).properties || {};
  const find = (t, re) => Object.keys(props(t)).find((k) => re.test(k));
  const t = wanted.name
    ? tools.find((x) => x.name === wanted.name) || fail(`The MCP server has no tool ${wanted.name}`)
    : tools.find(
        (x) =>
          /^(get|show|read|fetch|extract|generate|describe)\w*ddl/i.test(x.name) &&
          !/exec|run|apply/i.test(x.name),
      );
  if (!t) return null;
  const type = wanted.type || find(t, /type/i);
  const object =
    wanted.object || find(t, /^(object|table)?_?name$/i) || find(t, /^(object|table)$/i) || find(t, /name$/i);
  const owner = wanted.owner || find(t, /owner|schema/i);
  if (!object)
    fail(
      `Which argument of ${t.name} takes the name of the object? Set "dbDdl" in config.json, for example { "name": "${t.name}", "object": "<argument>" }. Arguments: ${Object.keys(props(t)).join(', ')}`,
    );
  const values = type && (props(t)[type] || {}).enum;
  return {
    name: t.name,
    // Null when the tool does not know this type of object.
    args(kind, ownerName, objectName) {
      const value = values ? values.find((v) => String(v).toUpperCase() === kind) : kind;
      if ((type && !value) || (!type && kind !== 'TABLE')) return null;
      return {
        ...(wanted.args || {}),
        ...(type ? { [type]: value } : {}),
        ...(owner ? { [owner]: ownerName } : {}),
        [object]: objectName,
      };
    },
  };
}
// The answer may be plain text, a block of Markdown, or JSON with the text inside.
function ddlText(text) {
  const out = [];
  const visit = (v) => {
    if (typeof v === 'string') out.push(v);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  try {
    visit(JSON.parse(text));
  } catch {
    out.push(text.replace(/^\s*```\w*\s*$/gm, ''));
  }
  return out.filter((t) => /\bCREATE\b/i.test(t)).join(';\n');
}
// Many servers cut long results unless they are asked for more rows.
function rowLimit(tool) {
  for (const [k, v] of Object.entries((tool.inputSchema || {}).properties || {}))
    if (/^(max_?_?rows?|row_?limit|limit|max_?results?)$/i.test(k))
      return { [k]: Math.min(v.maximum || 1000, 1000) };
  return {};
}

async function connect(server, name, wanted = {}, wantedDdl = {}) {
  if (!server.command && !server.url) fail(`The MCP server ${name} has neither "command" nor "url"`);
  const line = server.command ? overProcess(server) : overHttp(server);
  let id = 0;
  const call = async (method, params) => {
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer after ${TIMEOUT / 1000} seconds`)), TIMEOUT);
    });
    try {
      const m = await Promise.race([line.request({ id: ++id, method, params }), late]);
      if (m.error) throw new Error(m.error.message);
      return m.result || {};
    } catch (e) {
      return fail(`MCP server ${name}: ${mask(e.message)}`);
    } finally {
      clearTimeout(timer);
    }
  };
  const use = async (tool, args) => {
    const r = await call('tools/call', { name: tool, arguments: args });
    const text = [
      ...(r.content || []).map((c) => c.text || (c.resource && c.resource.text) || ''),
      r.content && r.content.length ? '' : JSON.stringify(r.structuredContent || ''),
    ].join('\n');
    if (r.isError) {
      // The message of the database, not the query around it.
      const errors = text.match(/\b(ORA|SP2|PLS)-\d+[^\n"]*|\bERROR:\s[^\n"]*/g);
      fail(`MCP server ${name}: ${mask(errors ? errors.slice(0, 3).join('; ') : text.trim()).slice(0, 500)}`);
    }
    return text;
  };
  try {
    await call('initialize', {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: 'testferry', version },
    });
    await line.notify({ method: 'notifications/initialized' });
    const tools = (await call('tools/list', {})).tools || [];
    const { tool, sql } = chooseTool(tools, wanted);
    const ddl = chooseDdl(tools, wantedDdl);
    // For example a tool that opens a connection by its name.
    for (const b of wanted.before || []) await use(b.name, b.args || {});
    return {
      tool: tool.name,
      query: async (text) => {
        const why = writes(text.replace(/\bDBMS_XMLGEN\.GETXML\(/g, 'GETXML('), true);
        if (why) throw new Error(`testferry built a query that is not read-only: ${why}`);
        return use(tool.name, { ...rowLimit(tool), ...(wanted.args || {}), [sql]: text });
      },
      ddl:
        ddl &&
        (async (kind, owner, object) => {
          const args = ddl.args(kind, owner, object);
          return args ? ddlText(await use(ddl.name, args)) : '';
        }),
      close: line.close,
    };
  } catch (e) {
    line.close();
    throw e;
  }
}

module.exports = { connect, chooseTool, chooseDdl, ddlText, rowLimit, expand };
