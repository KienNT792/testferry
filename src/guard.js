'use strict';
const fs = require('fs');
const path = require('path');
const { posix, read, isFile } = require('./util');
const { blankSql } = require('./sql');
const { BIN, PROJECTS, projectNames } = require('./paths');

// Kiro hook in front of the database MCP server. Exit code 2 blocks the call. When in doubt it blocks.
const HOOK = 'hooks/testferry-db-guard.json';
const WRITE =
  /^(INSERT|UPDATE|DELETE|MERGE|UPSERT|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|BEGIN|DECLARE|CALL|EXEC|EXECUTE|COMMIT|ROLLBACK|SAVEPOINT|RENAME|LOCK|FLASHBACK|PURGE|COMMENT|ANALYZE|AUDIT|NOAUDIT|EXPLAIN|START|HOST|SCRIPT|LOAD|COPY)\b|^[@!{]/i;
const READ = /^(SELECT|WITH|DESC|DESCRIBE|SHOW|INFO)\b/i;
// PostgreSQL: a change inside of WITH, and functions that change something or reach outside of the database.
const POSTGRES =
  /\bAS\s+(NOT\s+)?(MATERIALIZED\s+)?\(\s*(INSERT|UPDATE|DELETE|MERGE)\b|\b(SETVAL|SET_CONFIG|DBLINK\w*|LO_\w+|PG_(TERMINATE|CANCEL|RELOAD|ROTATE|READ|LS|STAT_FILE|ADVISORY|TRY_ADVISORY|SWITCH|CREATE|DROP|PROMOTE|SLEEP|LOGICAL|NOTIFY|STAT_RESET)\w*)\s*\(/i;
const SQL_KEY = /^(sql|query|queries|statements?|command|script|text|code)$/i;
const WRITE_TOOL =
  /(^|[_\-/.])(insert|update|delete|upsert|merge|write|create|drop|alter|truncate|modify|dml|ddl)([_\-/.]|$)/i;
const flat = (t) =>
  t
    .replace(/\s+/g, ' ')
    .replace(/[;\s]+$/, '')
    .trim();
function statements(sql) {
  const b = blankSql(sql);
  const out = [];
  let a = 0;
  for (let i = 0; i <= b.length; i++)
    if (i === b.length || b[i] === ';') {
      if (b.slice(a, i).trim())
        out.push(
          b
            .slice(a, i)
            .replace(/^[\s(]+/, '')
            .trim(),
        );
      a = i + 1;
    }
  return out;
}
// Why a piece of SQL is not read-only, or null.
function writes(sql, mustBeSql) {
  // PostgreSQL reads these in another way than the check below, so a statement could hide behind them.
  if (/(?<![\w$])\$(?:[A-Za-z_]\w*)?\$/.test(sql)) return 'it has a text between $$ marks';
  if (/\/\*(?:(?!\*\/)[\s\S])*\/\*/.test(sql)) return 'it has a comment inside of a comment';
  for (const s of statements(sql)) {
    if (WRITE.test(s))
      return `it starts with ${
        s
          .split(/[\s({]/)[0]
          .slice(0, 12)
          .toUpperCase() || 'a command'
      }`;
    if (mustBeSql && !READ.test(s)) return 'it is not a SELECT';
    if (!READ.test(s)) continue;
    const m =
      /\bFOR\s+(NO\s+KEY\s+)?UPDATE\b|\bINTO\b|\bNEXTVAL\b|\b(DBMS|UTL|HTTPURITYPE)\w*\s*[.(]|^WITH\s+(FUNCTION|PROCEDURE)\b/i.exec(
        s,
      ) || POSTGRES.exec(s);
    if (m) return `it contains ${m[0].replace(/\s+/g, ' ').toUpperCase()}`;
  }
  return null;
}
const knownQueries = () =>
  new Set(
    projectNames().flatMap((n) => {
      const d = path.join(PROJECTS, n, 'work');
      let l = [];
      try {
        l = fs.readdirSync(d).filter((f) => f.endsWith('.query.sql'));
      } catch {
        /* no query yet */
      }
      return l.flatMap((f) =>
        read(path.join(d, f))
          .split(/;\s*\n/)
          .map((s) => flat(s.replace(/^\s*--.*$/gm, '')))
          .filter(Boolean),
      );
    }),
  );
function judge(input, strict) {
  let data;
  try {
    data = JSON.parse(input.replace(/^\uFEFF/, ''));
  } catch {
    return 'testferry could not read the call';
  }
  const args =
    data &&
    (data.tool_input !== undefined
      ? data.tool_input
      : data.toolInput !== undefined
        ? data.toolInput
        : data.arguments);
  if (args === undefined) return 'testferry could not find the arguments of the call';
  const name = String(data.tool_name || data.toolName || '');
  if (WRITE_TOOL.test(name.replace(/([a-z])([A-Z])/g, '$1_$2'))) return `the tool ${name} changes data`;
  const found = [];
  const visit = (v, key) => {
    if (typeof v === 'string') {
      const isSql = SQL_KEY.test(key);
      found.push([v, isSql || READ.test(v.trim())]);
    } else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) visit(x, Array.isArray(v) ? key : k);
  };
  visit(args, typeof args === 'string' ? 'sql' : '');
  for (const [v, isSql] of found) {
    const w = writes(v, isSql);
    if (w) return w;
  }
  if (strict) {
    const known = knownQueries();
    for (const [v, isSql] of found)
      if (
        isSql &&
        /^\s*(\(|--.*\n|\s)*(SELECT|WITH)\b/i.test(v) &&
        !known.has(flat(v.replace(/^\s*--.*$/gm, '')))
      )
        return 'only queries printed by "testferry dbquery" are allowed, because they hide sensitive columns';
  }
  return null;
}
const guardCommands = {
  guard(pr, args, opt) {
    let why;
    try {
      why = judge(fs.readFileSync(0, 'utf8'), opt.strict);
    } catch (e) {
      why = `testferry failed: ${e.message}`;
    }
    if (!why) return 0;
    console.error(
      `Blocked by testferry: ${why}. This database is shared and read only for agents. Do not try another way. Test data belongs into the "seed" of a testferry case.`,
    );
    return 2;
  },
};
function hookFile(servers, strict) {
  return `${JSON.stringify({ version: 'v1', hooks: servers.map((s) => ({ name: `testferry-db-guard-${s}`, description: `Allow only ${strict ? 'testferry queries' : 'reading'} through the MCP server ${s}`, trigger: 'PreToolUse', matcher: `@${s}`, action: { type: 'command', command: `node "${posix(BIN)}" guard${strict ? ' --strict' : ''}` }, timeout: 10 })) }, null, 2)}\n`;
}
// The settings of a hook file that an earlier version wrote.
function hookSettings(text) {
  try {
    const hooks = JSON.parse(text).hooks;
    return {
      servers: hooks.map((h) => h.matcher.replace(/^@/, '')),
      strict: hooks.some((h) => / --strict$/.test(h.action.command)),
    };
  } catch {
    return null; // Somebody rewrote the file.
  }
}
const guarded = (dirs, server) =>
  dirs.some((d) => {
    const f = path.join(d, '.kiro', HOOK);
    return isFile(f) && read(f).includes(JSON.stringify(`@${server}`));
  });
module.exports = { HOOK, SQL_KEY, WRITE_TOOL, writes, judge, hookFile, hookSettings, guarded, guardCommands };
