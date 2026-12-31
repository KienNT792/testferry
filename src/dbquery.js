'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isFile, uniq, fail, write } = require('./util');
const { objName, blankSql } = require('./sql');
const { trace } = require('./trace');
const { WS } = require('./paths');
const { json } = require('./project');
const { DIALECTS } = require('./dialect');
const { routineTables, NUMERIC } = require('./seed');

const SENSITIVE =
  /(^|_)(\w*NAME|\w*PHONE\w*|MOBILE\w*|TEL|FAX|\w*E?MAIL\w*|ADDR\w*|STREET|BIRTH\w*|DOB|PASSPORT\w*|CCCD|CMND|CMT|IDENTITY\w*|TAX\w*|CARD\w*|CUSTODY\w*|PASS\w*|PWD|PIN|OTP|SECRET\w*|TOKEN\w*|SIGN\w*|NOTE\w*|REMARK\w*|CONTENT\w*|DESCRIPTION|COMMENT\w*|IP|DEVICE\w*)(_|$)|(ID|ACC|ACCT|ACCOUNT|BANK)_?(NO|NUM|NUMBER|CARD)(_|$)/;
const isSensitive = (pr, c) => {
  const has = (l) => (l || []).some((x) => new RegExp(x, 'i').test(c.name));
  return !has(pr.cfg.publicColumns) && (SENSITIVE.test(c.name) || has(pr.cfg.sensitiveColumns));
};
const isLob = (c) => /LOB|RAW|LONG|XML|BFILE|JSON|SDO_|BYTEA|TSVECTOR|GEOMETRY|GEOGRAPHY/.test(c.type);
const sqlName = (c) => c.sql || c.name;
// Fake value made in the database: equal inputs give equal outputs, so that keys still match.
function maskSql(c, d = DIALECTS.oracle) {
  const pg = d.key === 'postgres';
  const column = sqlName(c);
  const digest = pg ? `ABS(HASHTEXT(${column}::text)::bigint)` : `ORA_HASH(${column})`;
  const size = /\(\s*(\d+)/.exec(c.type);
  const n = size ? Number(size[1]) : null;
  let v;
  if (pg && /^(BOOL|UUID|INET|CIDR|MACADDR|INTERVAL|TIME\b)|\]$/.test(c.type)) return `NULL AS ${column}`;
  if (/^(DATE|TIMESTAMP)/.test(c.type)) v = `DATE '1990-01-01'`;
  else if (NUMERIC.test(c.type)) {
    const m = /\(\s*(\d+)\s*(?:,\s*(\d+))?/.exec(c.type);
    const digits = Math.min(9, m ? Number(m[1]) - Number(m[2] || 0) : 9);
    v = `MOD(${digest}, ${10 ** Math.max(1, digits)})`;
  } else v = `SUBSTR('T' || ${digest}, 1, ${Math.min(n || 11, 11)})`;
  return `CASE WHEN ${column} IS NULL THEN NULL ELSE ${v} END AS ${column}`;
}
function conditions(text) {
  const b = blankSql(text);
  if (
    /--|\/\*/.test(text) ||
    /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|BEGIN|EXEC\w*|CALL|COMMIT|INTO|DBMS_\w+|UTL_\w+|SYS|COPY|DO|PG_\w+|LO_\w+|DBLINK\w*|SETVAL|NEXTVAL|SET_CONFIG)\b/i.test(
      b,
    )
  )
    fail('--where may hold only simple conditions');
  const out = [];
  let a = 0;
  for (let i = 0; i <= b.length; i++)
    if (i === b.length || b[i] === ';') {
      const p = text.slice(a, i).trim();
      a = i + 1;
      if (!p) continue;
      const m = /^([\w$#."]+)\s*:\s*([\s\S]+)$/.exec(p);
      if (!m) fail(`--where: write "TABLE: condition", separated by ";". Got: ${p}`);
      if (closeCount(m[2])) fail('--where: brackets do not match');
      out.push({ table: objName(m[1]), where: m[2].trim() });
    }
  return out;
}
const closeCount = (t) => {
  let d = 0;
  for (const c of blankSql(t)) {
    if (c === '(') d++;
    else if (c === ')' && --d < 0) return true;
  }
  return d !== 0;
};
const words = (name, server) =>
  `${name} ${[server.command, ...(Array.isArray(server.args) ? server.args : [])].map((x) => path.basename(String(x || ''))).join(' ')}`;
// Links between tables: foreign keys first, then a column with the same name as a one-column primary key.
function links(tabs) {
  const out = [];
  for (const t of tabs)
    for (const f of t.fks) {
      const p = tabs.find((x) => x.name === f.table);
      if (p && p.pk.length === f.columns.length)
        out.push({ child: t.name, cols: f.columns, parent: p.name, keys: p.pk, guess: false });
    }
  for (const p of tabs)
    if (p.pk.length === 1 && !/^(ID|CODE|TYPE|STATUS)$/.test(p.pk[0]))
      for (const t of tabs)
        if (
          t !== p &&
          t.columns.some((c) => c.name === p.pk[0]) &&
          !out.some((l) => l.child === t.name && l.parent === p.name) &&
          !(t.pk.length === 1 && t.pk[0] === p.pk[0])
        )
          out.push({ child: t.name, cols: p.pk, parent: p.name, keys: p.pk, guess: true });
  return out;
}
// Database MCP servers in the Kiro settings. Reads names and approvals only, never prints commands, arguments or environment.
function mcpServers(dbMcp, dialect) {
  return mcpEntries(dbMcp, dialect).map(({ name, scope, auto }) => ({ name, scope, auto }));
}
// With the settings that start a server. They may hold passwords: use them, never print them.
// With several servers, the name often shows which one leads to a database of this kind.
function mcpEntries(dbMcp, dialect) {
  let subs = [];
  try {
    subs = fs
      .readdirSync(WS, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== '.kiro')
      .map((e) => [e.name, path.join(WS, e.name)]);
  } catch {
    /* unreadable */
  }
  const out = [];
  for (const [scope, dir] of [['workspace', WS], ...subs, ['user', os.homedir()]]) {
    const f = path.join(dir, '.kiro/settings/mcp.json');
    if (!isFile(f)) continue;
    let l;
    try {
      l = json(f).mcpServers || {};
    } catch {
      continue;
    }
    for (const [name, v] of Object.entries(l))
      if (
        v &&
        !v.disabled &&
        !out.some((x) => x.name === name) &&
        (dbMcp
          ? name === dbMcp
          : /database|jdbc|(^|[-_ ])(db|sql)([-_ ]|$)/i.test(words(name, v)) ||
            Object.values(DIALECTS).some((d) => d.server.test(words(name, v))))
      )
        out.push({ name, scope, auto: Array.isArray(v.autoApprove) ? v.autoApprove : [], server: v });
  }
  if (!dialect || dbMcp) return out;
  const own = out.filter((x) => dialect.server.test(words(x.name, x.server)));
  if (own.length) return own;
  return out.filter((x) => !Object.values(DIALECTS).some((d) => d.server.test(words(x.name, x.server))));
}
const dbCommands = {
  dbquery(pr, args, opt) {
    const n = args[0] || fail('Usage: testferry dbquery <case> --where "T_ORDER: ID = 5; ACCOUNT: ID = 7"');
    const e = pr.endpoint(json(pr.caseFile(n)).endpoint);
    const t = trace(pr.java, e.method);
    const names = uniq([...t.tables, ...t.related, ...t.routines.flatMap((r) => routineTables(pr, r))]);
    const tabs = names.map((x) => pr.db.table(x) || pr.init.table(x)).filter((x) => x && x.columns.length);
    if (!tabs.length) fail(`${n} uses no table with known columns`);
    if (!opt.where) {
      console.log(
        `Tables of ${n}: ${tabs.map((x) => `${x.name} (key ${x.pk.join('+') || 'unknown'})`).join(', ')}`,
      );
      fail('Add --where with the values of the old request, for example --where "T_ORDER: ID = 5"');
    }
    const roots = conditions(opt.where);
    for (const r of roots)
      if (!tabs.some((x) => x.name === r.table))
        fail(`${r.table} is not a table of ${n}. Tables: ${tabs.map((x) => x.name).join(', ')}`);
    const known = new Map(roots.map((r) => [r.table, { where: r.where, how: 'given' }]));
    const ls = links(tabs);
    const columnNames = (tableName, list) => {
      const { columns } = tabs.find((x) => x.name === tableName);
      return list.map((n) => sqlName(columns.find((c) => c.name === n) || { name: n }));
    };
    for (let more = true; more;) {
      more = false;
      for (const l of ls)
        for (const [a, ac, b, bc] of [
          [l.child, l.cols, l.parent, l.keys],
          [l.parent, l.keys, l.child, l.cols],
        ])
          if (known.has(a) && !known.has(b)) {
            const w = (tableName, c) => {
              const l = columnNames(tableName, c);
              return l.length > 1 ? `(${l.join(', ')})` : l[0];
            };
            known.set(b, {
              where: `${w(b, bc)} IN (SELECT ${columnNames(a, ac).join(', ')} FROM ${sqlName(tabs.find((x) => x.name === a))} WHERE ${known.get(a).where})`,
              how: `${l.guess ? 'GUESSED by column name' : 'foreign key'} from ${a}`,
            });
            more = true;
          }
    }
    const mcp = mcpServers(pr.cfg.dbMcp, pr.dialect);
    // A person decides once per table what the agent may see.
    const ok = pr.approvals().dbTables || [];
    const wait = [...known.keys()].filter((x) => !ok.includes(x) && !ok.includes('*'));
    const used = tabs.filter((x) => known.has(x.name));
    if (wait.length) {
      console.log(
        'These tables are not approved for reading. The agent, and so the AI model, will see the plain columns:',
      );
      for (const x of used.filter((y) => wait.includes(y.name))) {
        const c = x.columns.filter((y) => !isLob(y));
        console.log(
          `- ${x.name}\n  masked: ${
            c
              .filter((y) => isSensitive(pr, y))
              .map((y) => y.name)
              .join(', ') || 'none'
          }\n  plain:  ${c
            .filter((y) => !isSensitive(pr, y))
            .map((y) => y.name)
            .join(', ')}`,
        );
      }
      console.log(
        `\nNEXT user: check the plain columns. Add more to "sensitiveColumns" in ${pr.conf} if needed, then add the tables to "dbTables" in ${pr.rel(pr.k('approvals.json'))}`,
      );
      return 1;
    }
    const schema = pr.cfg.dbSchema ? `${pr.cfg.dbSchema}.` : '';
    // A name that has a schema already keeps it.
    const place = (t) => (sqlName(t).includes('.') ? sqlName(t) : `${schema}${sqlName(t)}`);
    const sql = used.map((x) => {
      const { where, how } = known.get(x.name);
      const columns = x.columns
        .filter((c) => !isLob(c) && !c.computed)
        .map((c) => (isSensitive(pr, c) ? maskSql(c, pr.dialect) : sqlName(c)));
      const limit = pr.dialect.key === 'postgres' ? '\nLIMIT 5' : '\n  AND ROWNUM <= 5';
      return `-- ${x.name}: ${how}\nSELECT ${columns.join(', ')}\nFROM ${place(x)}\nWHERE ${
        schema ? where.replace(/\bFROM (?=["\w]+ )/g, `FROM ${schema}`) : where
      }${limit};`;
    });
    const left = tabs.filter((x) => !known.has(x.name) && !t.writeOnly.includes(x.name)).map((x) => x.name);
    const f = pr.k(`work/${n}.query.sql`);
    write(f, sql.join('\n\n') + '\n');
    console.log(`${sql.join('\n\n')}\n`);
    if (left.length)
      console.log(`No link found to: ${left.join(', ')}. Add a condition for them if the case needs them.`);
    console.log(
      `Saved: ${pr.rel(f)}\nNEXT agent: run each SELECT ${mcp.length === 1 ? `with the MCP server "${mcp[0].name}"` : 'with the database MCP server'} as it is, then copy the rows into "seed" of the case`,
    );
    if (mcp.length > 1)
      console.log(
        `Several database servers: ${mcp.map((x) => x.name).join(', ')}. Ask the user which one reads SIT or UAT, and set "dbMcp" in ${pr.conf}`,
      );
    return 0;
  },
};
module.exports = { mcpServers, mcpEntries, isSensitive, maskSql, conditions, links, dbCommands };
