'use strict';
const { PLACEHOLDER, read, uniq, fail, write, walk } = require('./util');
const { sqlTables, blankSql, Schema } = require('./sql');
const { trace } = require('./trace');
const { mcpEntries } = require('./dbquery');
const { otherDatabases } = require('./datasources');
const { connect } = require('./mcp');
const { Catalog, SYSTEM, NAME } = require('./catalog');
const { table, routineObject } = require('./seed');
const { SECRET } = require('./project');
const { target, addObjects } = require('./schema-files');
const { protectedBranch } = require('./reference');

// Finds out which tables and routines the service needs from a shared database, follows their dependencies, and
// writes them as files for the temporary database of the tests.

const RESERVED = new Set(
  'ACCESS ADD ALL ALTER AND ANY AS ASC AUDIT BETWEEN BY CHAR CHECK CLUSTER COLUMN COMMENT COMPRESS CONNECT CREATE CURRENT DATE DECIMAL DEFAULT DELETE DESC DISTINCT DROP ELSE EXCLUSIVE EXISTS FILE FLOAT FOR FROM GRANT GROUP HAVING IDENTIFIED IMMEDIATE IN INCREMENT INDEX INITIAL INSERT INTEGER INTERSECT INTO IS LEVEL LIKE LOCK LONG MAXEXTENTS MINUS MODE MODIFY NOAUDIT NOCOMPRESS NOT NOWAIT NULL NUMBER OF OFFLINE ON ONLINE OPTION OR ORDER PCTFREE PRIOR PUBLIC RAW RENAME RESOURCE REVOKE ROW ROWID ROWNUM ROWS SELECT SESSION SET SHARE SIZE SMALLINT START SUCCESSFUL SYNONYM SYSDATE TABLE THEN TO TRIGGER UID UNION UNIQUE UPDATE USER VALIDATE VALUES VARCHAR VARCHAR2 VIEW WHENEVER WHERE WITH'.split(
    ' ',
  ),
);
const q = (n) => (/^[A-Z][A-Z\d_$#]*$/.test(n) && !RESERVED.has(n) ? n : `"${n}"`);
const OWN = /^(DBMS|UTL|CTX|OWA)_|^G?V\$|^(DUAL|HTP|HTF)$/;
const group = (rows, key) => {
  const m = new Map();
  for (const r of rows) {
    const k = key(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};
const id = (owner, name) => `${owner}.${name}`;

// Names of tables, routines and sequences in the code of the service.
function neededNames(pr) {
  const out = new Map();
  const add = (n, why) => out.has(n) || out.set(n, why);
  for (const e of pr.endpoints) {
    const t = trace(pr.java, e.method);
    for (const n of [...t.tables, ...t.related, ...t.routines]) add(n.toUpperCase(), `${e.verb} ${e.path}`);
  }
  const texts = [...pr.java.types.map((t) => t.code), ...walk(pr.need('service'), ['.xml']).map(read)];
  for (const text of texts) {
    for (const m of text.matchAll(/\b([A-Za-z][\w$#]*)\.NEXTVAL\b/gi))
      add(m[1].toUpperCase(), 'sequence in the code');
    for (const m of text.matchAll(/sequenceName\s*=\s*"(?:\w+\.)?([\w$#]+)"/g))
      add(m[1].toUpperCase(), 'sequence in the code');
  }
  return out;
}

class Pull {
  constructor(pr, catalog) {
    this.pr = pr;
    this.catalog = catalog;
    this.objects = new Map();
    this.aliases = new Map();
    this.grants = new Set();
    this.missing = [];
    this.notes = [];
    this.ignored = new Set();
    this.init = !pr.cfg.initSchema || pr.cfg.initSchema === PLACEHOLDER ? new Schema([]) : pr.init;
    this.ignore = (pr.cfg.dbIgnore || []).map((x) => new RegExp(`^(${x})$`, 'i'));
  }
  // Finds the owner of each name. "wanted" holds [name, reason, owner or empty].
  async resolve(wanted) {
    const open = wanted.filter(([n]) => n.split('.').every((x) => NAME.test(x)));
    // Oracle's own names are clear without a question, and a careful server may refuse to hear them.
    const parts = uniq(open.flatMap(([n]) => n.split('.'))).filter((n) => !OWN.test(n));
    const objects = group(await this.catalog.objects(parts), (r) => r[1]);
    const synonyms = group(await this.catalog.synonyms(parts), (r) => r[1]);
    const further = [];
    const found = [];
    for (const [full, why, owner] of open) {
      const p = full.split('.');
      if (OWN.test(p[0])) {
        this.system('SYS', p[0]);
        continue;
      }
      // PKG.PROCEDURE, OWNER.PROCEDURE or OWNER.PKG.PROCEDURE
      const candidates =
        p.length === 1
          ? [[owner || '', p[0]]]
          : p.length === 2
            ? [
                [p[0], p[1]],
                [owner || '', p[0]],
              ]
            : [[p[0], p[1]]];
      let hit = false;
      for (const [o, n] of candidates) {
        const l = (objects.get(n) || []).filter((r) => !SYSTEM.test(r[0]) && (!o || r[0] === o));
        const owners = uniq(l.map((r) => r[0]));
        const own =
          [this.schema, this.current].find((x) => owners.includes(x)) ||
          (owners.length === 1 ? owners[0] : '');
        if (owners.length && !own) {
          this.notes.push(
            `${n} exists in several schemas: ${owners.join(', ')}. Set "dbSchema" in ${this.pr.conf}`,
          );
          hit = true;
          break;
        }
        if (own) {
          found.push({ owner: own, name: n, why, types: l.filter((r) => r[0] === own).map((r) => r[2]) });
          hit = true;
          break;
        }
        const s = (synonyms.get(n) || []).filter((r) => !o || r[0] === o);
        const syn =
          [this.schema, this.current, 'PUBLIC'].map((x) => s.find((r) => r[0] === x)).find(Boolean) || s[0];
        if (!syn) continue;
        hit = true;
        if (syn[4])
          this.notes.push(
            `${n} lies in another database (link ${syn[4]}). Write a table or a fake for it by hand`,
          );
        else if (SYSTEM.test(syn[2])) this.system(syn[2], syn[3]);
        else {
          if (syn[3] !== n) this.aliases.set(n, syn[3]);
          further.push([syn[3], why, syn[2]]);
        }
        break;
      }
      if (!hit) this.missing.push([full, why]);
    }
    if (further.length) found.push(...(await this.resolve(further)));
    return found;
  }
  // Oracle's own packages and views. Not everybody may use all of them.
  system(owner, name) {
    if (/^G?V\$/.test(name)) name = name.replace('$', '_$');
    if (/^(DBMS|UTL|CTX|OWA)_/.test(name) && name !== 'DBMS_STANDARD')
      this.grants.add(`GRANT EXECUTE ON ${owner}.${name} TO PUBLIC;`);
    else if (/^(G?V_\$|DBA_)/.test(name)) this.grants.add(`GRANT SELECT ON ${owner}.${q(name)} TO PUBLIC;`);
  }
  inInit(name) {
    return Boolean(this.init.find(name));
  }
  // Follows everything that is needed to create the objects and to compile the routines.
  async explore(names) {
    this.current = await this.catalog.session();
    this.schema = (this.pr.cfg.dbSchema || '').toUpperCase();
    let next = await this.resolve([...names].map(([n, why]) => [n, why, '']));
    let light = [];
    while (next.length || light.length) {
      const fresh = [];
      for (const [l, isLight] of [
        [next, false],
        [light, true],
      ])
        for (const o of l) {
          const known = this.objects.get(id(o.owner, o.name));
          if (known && (isLight || !known.light)) continue;
          if (this.inInit(o.name)) continue;
          if (this.ignore.some((r) => r.test(o.name))) {
            this.ignored.add(o.name);
            continue;
          }
          const other = [...this.objects.values()].find((x) => x.name === o.name && x.owner !== o.owner);
          if (other) {
            this.notes.push(
              `${o.name} is needed from ${other.owner} and ${o.owner}. Only the one of ${other.owner} is taken`,
            );
            continue;
          }
          const x = { ...o, light: isLight };
          this.objects.set(id(o.owner, o.name), x);
          fresh.push(x);
        }
      this.catalog.log(`${this.objects.size} objects found`);
      [next, light] = await this.expand(fresh);
    }
    await this.structure();
  }
  async expand(fresh) {
    if (!fresh.length) return [[], []];
    const names = fresh.map((o) => o.name);
    const isFresh = (owner, name) => fresh.find((o) => o.owner === owner && o.name === name);
    const wanted = [];
    for (const [owner, name, type, rOwner, rName, rType, link] of await this.catalog.dependencies(names)) {
      const o = isFresh(owner, name);
      if (!o || type === 'SYNONYM') continue;
      const why = `used by ${name}`;
      if (link)
        this.notes.push(
          `${name} uses ${rName} of another database (link ${link}). It will not compile without a fake`,
        );
      else if (SYSTEM.test(rOwner)) {
        this.system(rOwner, rName);
      } else if (rType === 'SYNONYM') wanted.push([rName, why, rOwner === 'PUBLIC' ? '' : rOwner]);
      else if (rType !== 'NON-EXISTENT' && !(rOwner === owner && rName === name))
        wanted.push([rName, why, rOwner]);
    }
    const tables = fresh.filter((o) => o.types.includes('TABLE'));
    const tableNames = tables.map((o) => o.name);
    const parents = [];
    if (tables.length) {
      for (const [owner, name, on, trigger, status] of await this.catalog.triggers(tableNames)) {
        const o = isFresh(owner, name);
        if (!o || o.light || status !== 'ENABLED') continue;
        wanted.push([trigger, `trigger of ${name}`, on]);
      }
      for (const [owner, name, , text] of await this.catalog.defaults(tableNames))
        if (isFresh(owner, name))
          for (const m of text.matchAll(/(?:"?([\w$#]+)"?\.)?"?([\w$#]+)"?\."?NEXTVAL"?/gi))
            if (!/^ISEQ\$\$_/.test(m[2]))
              wanted.push([m[2].toUpperCase(), `default in ${name}`, (m[1] || owner).toUpperCase()]);
      const fks = (await this.catalog.constraints(tableNames)).filter(
        (r) => r[3] === 'R' && r[8] === 'ENABLED' && isFresh(r[0], r[1]),
      );
      const keys = new Map((await this.catalog.keys(fks.map((r) => r[6]))).map((r) => [id(r[0], r[1]), r]));
      for (const r of fks) {
        const p = keys.get(id(r[5], r[6]));
        if (p) parents.push([p[2], `parent of ${r[1]}`, p[0]]);
      }
    }
    const unique = (l, isLight) =>
      [...new Map(l.map((x) => [id(x[2], x[0]), x])).values()].filter(([name, , owner]) => {
        const o = this.objects.get(id(owner, name));
        return !o || (o.light && !isLight);
      });
    return [await this.resolve(unique(wanted, false)), await this.resolve(unique(parents, true))];
  }
  // Tables, sequences and foreign keys as SQL.
  async structure() {
    const c = this.catalog;
    const all = [...this.objects.values()];
    const names = (type) => all.filter((o) => o.types.includes(type)).map((o) => o.name);
    const mine = (owner, name) => this.objects.get(id(owner, name));
    this.sql = [];
    const tables = names('TABLE');
    const by = (rows, a = 0, b = 1) => group(rows, (r) => id(r[a], r[b]));
    const info = by(await c.tables(tables));
    const columns = by(await c.columns([...tables, ...names('VIEW')]));
    const defaults = new Map((await c.defaults(tables)).map((r) => [id(id(r[0], r[1]), r[2]), r[3].trim()]));
    const constraints = by(await c.constraints(tables));
    const wanted = [...constraints.values()].flat().filter((r) => mine(r[0], r[1]) && r[8] === 'ENABLED');
    const targets = new Map(
      (await c.keys(wanted.filter((r) => r[3] === 'R').map((r) => r[6]))).map((r) => [id(r[0], r[1]), r]),
    );
    const keyColumns = by(
      await c.keyColumns(wanted.filter((r) => r[3] !== 'C').flatMap((r) => [r[2], r[6]])),
    );
    const checks = new Map((await c.checks(tables, wanted)).map((r) => [id(r[0], r[1]), r[2].trim()]));
    const indexes = by(await c.indexes(tables));
    const expressions = new Map(
      (await c.expressions(tables)).map((r) => [`${r[0]}.${r[1]}.${r[2]}`, r[3].trim()]),
    );
    const rules = new Map((await c.deleteRules(tables)).map((r) => [id(r[0], r[1]), r[2]]));
    this.columns = columns;
    for (const o of all.filter((x) => x.types.includes('TABLE'))) {
      const key = id(o.owner, o.name);
      if (o.types.includes('MATERIALIZED VIEW'))
        this.notes.push(`${o.name} is a materialized view. It becomes a plain table`);
      const cols = columns.get(key);
      if (!cols) {
        this.notes.push(`the columns of ${o.name} are not visible to this database user`);
        continue;
      }
      const cons = (constraints.get(key) || []).filter((r) => r[8] === 'ENABLED');
      const colsOf = (r, own = r[0], name = r[2]) =>
        (keyColumns.get(id(own, name)) || []).map((x) => q(x[2])).join(', ');
      const named = (r) => (r[4] === 'USER NAME' ? `CONSTRAINT ${q(r[2])} ` : '');
      const lines = cols.map((r) => this.column(r, defaults.get(id(key, r[2]))));
      for (const r of cons)
        if (r[3] === 'P' || r[3] === 'U')
          lines.push(`${named(r)}${r[3] === 'P' ? 'PRIMARY KEY' : 'UNIQUE'} (${colsOf(r)})`);
        else if (r[3] === 'C') {
          const text = checks.get(id(r[0], r[2])) || '';
          if (text && !/^"[^"]+" IS NOT NULL$/.test(text))
            lines.push(`${named(r)}CHECK (${this.local(text)})`);
        }
      const [, , temporary, duration] = (info.get(key) || [[]])[0];
      const isTemporary = temporary === 'Y';
      this.sql.push({
        kind: 'TABLE',
        name: o.name,
        text: `CREATE ${isTemporary ? 'GLOBAL TEMPORARY ' : ''}TABLE ${q(o.name)} (\n  ${lines.join(',\n  ')}\n)${isTemporary ? ` ON COMMIT ${/SESSION/.test(duration || '') ? 'PRESERVE' : 'DELETE'} ROWS` : ''}`,
      });
      const backed = new Set(cons.map((r) => r[2]));
      const unique = [
        ...group(
          (indexes.get(key) || []).filter((r) => !backed.has(r[2])),
          (r) => r[2],
        ),
      ];
      const keyLists = new Set(cons.filter((r) => /[PU]/.test(r[3])).map((r) => colsOf(r)));
      const extra = unique
        .map(([n, l]) => [
          n,
          l
            .map((r) =>
              expressions.has(`${r[0]}.${r[2]}.${r[4]}`)
                ? this.local(expressions.get(`${r[0]}.${r[2]}.${r[4]}`))
                : q(r[3]),
            )
            .join(', '),
        ])
        .filter(([, l]) => !keyLists.has(l))
        .map(([n, l]) => `CREATE UNIQUE INDEX ${q(n)} ON ${q(o.name)} (${l})`);
      if (extra.length) this.sql[this.sql.length - 1].text += `;\n${extra.join(';\n')}`;
      const fks = cons
        .filter((r) => r[3] === 'R' && targets.has(id(r[5], r[6])))
        .map((r) => ({ r, to: targets.get(id(r[5], r[6])) }))
        .filter(({ to }) => mine(to[0], to[2]) || this.inInit(to[2]))
        .map(
          ({ r, to }) =>
            `ALTER TABLE ${q(o.name)} ADD ${named(r)}FOREIGN KEY (${colsOf(r)}) REFERENCES ${q(to[2])} (${colsOf(r, r[5], r[6])})${rules.has(id(r[0], r[2])) ? ` ON DELETE ${rules.get(id(r[0], r[2]))}` : ''}`,
        );
      if (fks.length) this.sql.push({ kind: 'FOREIGN KEY', name: o.name, text: fks.join(';\n') });
    }
    for (const [owner, name, min, max, step, cycle, cache] of await c.sequences(names('SEQUENCE'))) {
      if (!mine(owner, name)) continue;
      // The current value is data of the shared environment. Tests begin at the start.
      const up = Number(step) > 0;
      this.sql.push({
        kind: 'SEQUENCE',
        name,
        text: `CREATE SEQUENCE ${q(name)}${up ? ` START WITH ${min}` : ''} INCREMENT BY ${step}${up && min !== '1' ? ` MINVALUE ${min}` : ''}${/^9{27,}$/.test(max) || !up ? '' : ` MAXVALUE ${max}`}${cycle === 'Y' ? ' CYCLE' : ''}${Number(cache) > 1 ? ` CACHE ${cache}` : ' NOCACHE'}`,
      });
    }
    for (const [name, to] of this.aliases)
      this.sql.push({ kind: 'SYNONYM', name, text: `CREATE OR REPLACE SYNONYM ${q(name)} FOR ${q(to)}` });
  }
  column(
    [, , name, type, typeOwner, length, chars, used, precision, scale, nullable, virtual, identity, onNull],
    value,
  ) {
    let t = type;
    if (typeOwner && !SYSTEM.test(typeOwner) && typeOwner !== 'PUBLIC') t = q(type);
    else if (/^(VARCHAR2|CHAR)$/.test(type)) t = `${type}(${used === 'C' ? `${chars} CHAR` : length})`;
    else if (/^N(VARCHAR2|CHAR)$/.test(type)) t = `${type}(${chars})`;
    else if (type === 'RAW' || type === 'UROWID') t = `${type}(${length})`;
    else if (type === 'NUMBER')
      t = precision
        ? `NUMBER(${precision}${Number(scale) ? `, ${scale}` : ''})`
        : scale === '0'
          ? 'NUMBER(*, 0)'
          : 'NUMBER';
    else if (type === 'FLOAT') t = `FLOAT(${precision})`;
    const head = `${q(name)} ${t}`;
    if (virtual === 'YES') return `${head} GENERATED ALWAYS AS (${this.local(value || 'NULL')})`;
    const notNull = nullable === 'N' ? ' NOT NULL' : '';
    if (identity === 'YES') return `${head} GENERATED BY DEFAULT AS IDENTITY${notNull}`;
    return `${head}${value && !/^NULL$/i.test(value) ? ` DEFAULT ${onNull === 'YES' ? 'ON NULL ' : ''}${this.local(value)}` : ''}${notNull}`;
  }
  // All objects land in one schema, so the names of the old owners have to go.
  local(text) {
    const owners = uniq([...this.objects.values()].map((o) => o.owner));
    return owners.reduce(
      (t, o) =>
        t.replace(
          new RegExp(`(?<![\\w$#."])"?${o.replace(/\$/g, '\\$')}"?\\s*\\.\\s*(?="?[A-Za-z])`, 'gi'),
          '',
        ),
      text,
    );
  }
  // The code of views and routines. Only now, because it is long.
  async sources() {
    const views = [...this.objects.values()].filter((o) => o.types.includes('VIEW'));
    for (const [owner, name, text] of await this.catalog.views(views.map((o) => o.name))) {
      if (!this.objects.has(id(owner, name))) continue;
      const cols = (this.columns.get(id(owner, name)) || []).map((r) => q(r[2]));
      this.sql.push({
        kind: 'VIEW',
        name,
        text: `CREATE OR REPLACE FORCE VIEW ${q(name)}${cols.length ? ` (${cols.join(', ')})` : ''} AS\n${this.local(text.trim())}`,
      });
    }
    const code = [...this.objects.values()].flatMap((o) =>
      o.types
        .filter((t) => /^(PACKAGE|PACKAGE BODY|PROCEDURE|FUNCTION|TYPE|TYPE BODY|TRIGGER)$/.test(t))
        .map((t) => [o, t]),
    );
    let n = 0;
    for (const [o, type] of code) {
      if (++n % 25 === 0) this.catalog.log(`${n} of ${code.length} sources read`);
      const text = (
        (await this.catalog.optional(() => this.catalog.source(o.owner, o.name, type))) || ''
      ).trim();
      if (!text) {
        this.notes.push(
          `the source of ${type} ${o.name} is not visible to this database user, or the MCP server refuses the query`,
        );
        continue;
      }
      if (/^[^\n]*\bwrapped\b/i.test(text))
        this.notes.push(`${o.name} is wrapped. It works only in a database of the same version or newer`);
      this.sql.push({ kind: type, name: o.name, text: `CREATE OR REPLACE ${this.local(text)}` });
    }
    // A package without a visible body fails only when a test runs. Say it now.
    for (const o of this.objects.values())
      if (o.types.includes('PACKAGE') && !o.types.includes('PACKAGE BODY'))
        this.notes.push(`${o.name} has no body, or this database user may not see it`);
  }
  // What a person has to look at in the code.
  inspect() {
    const have = new Set([...this.objects.values()].map((o) => o.name));
    const out = [];
    for (const o of this.sql) {
      const lines = o.text.split('\n');
      const at = (re) => lines.flatMap((l, i) => (re.test(l) ? [i + 1] : []));
      const secrets = at(
        /\b\w*(passw|pwd|secret|token|api_?key)\w*\s*(?:(?:CONSTANT\s+)?\w+(?:\([^)]*\))?\s*)?(:=|=>|=)\s*'[^']+'/i,
      );
      if (secrets.length || SECRET.some(([re]) => o.text.search(re) !== -1))
        out.push(
          `${o.kind} ${o.name} may contain a password or a key${secrets.length ? ` (line ${secrets.slice(0, 5).join(', ')})` : ''}`,
        );
      if (
        /@\w[\w$#.]*/.test(blankSql(o.text).replace(/@@/g, '')) &&
        /BODY|PROCEDURE|FUNCTION|VIEW|TRIGGER/.test(o.kind)
      )
        out.push(`${o.kind} ${o.name} uses a database link`);
      if (/\bUTL_(HTTP|SMTP|TCP|MAIL)\b/i.test(blankSql(o.text)))
        out.push(`${o.kind} ${o.name} calls other systems over the network`);
      if (lines.some((l) => l.length > 2400))
        out.push(`${o.kind} ${o.name} has lines that are too long for SQL*Plus`);
      if (/\bEXECUTE\s+IMMEDIATE\b|\bDBMS_SQL\b|\bOPEN\s+\w+\s+FOR\s+'/i.test(blankSql(o.text))) {
        const texts = [...o.text.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]);
        const lost = uniq(texts.flatMap((t) => sqlTables(t))).filter(
          (n) => NAME.test(n) && !have.has(n) && !this.inInit(n),
        );
        out.push(
          `${o.kind} ${o.name} builds SQL at run time${lost.length ? ` and names ${lost.slice(0, 6).join(', ')} there. If they are tables: schema pull ${lost.slice(0, 6).join(',')}` : ''}`,
        );
      }
    }
    return out;
  }
}

function report(pr, p) {
  const f = pr.k('work/schema-pull.md');
  const rows = [...p.objects.values()].sort((a, b) => (a.types[0] + a.name < b.types[0] + b.name ? -1 : 1));
  write(
    f,
    `# Objects from the shared database\n\n${table(
      ['Object', 'Type', 'Schema', 'Reason'],
      rows.map((o) => [o.name, o.types.join(', '), o.owner, o.why]),
    )}\n\n## Not found\n\n${table(['Name', 'Needed by'], p.missing)}\n\n## Notes\n\n${
      uniq([...p.notes, ...p.catalog.notes])
        .map((n) => `- ${n}`)
        .join('\n') || 'none'
    }\n`,
  );
  return f;
}
const some = (l, n = 10) => `${l.slice(0, n).join(', ')}${l.length > n ? `, +${l.length - n} more` : ''}`;

async function pull(pr, names, opt) {
  const servers = mcpEntries(pr.cfg.dbMcp);
  if (!servers.length)
    fail(
      `No database MCP server found in .kiro/settings/mcp.json. If it has an unusual name, set "dbMcp" in ${pr.conf}`,
    );
  if (servers.length > 1)
    fail(
      `Several database servers: ${servers.map((s) => s.name).join(', ')}. Set "dbMcp" in ${pr.conf} to the one that reads SIT`,
    );
  const [{ name, server }] = servers;
  if (!pr.approvals().dbStructure) {
    console.log(
      `testferry would start the MCP server "${name}" itself and read the structure of the database:\n- names, columns, keys, sequences, and the source code of views, routines and triggers\n- only SELECT on the views ALL_* of Oracle, and the DDL tool of the server if it has one. Never a row of a table, never a change\n- Kiro does not ask for each of these calls, because they do not go through Kiro\n\nNEXT user: if this is fine, set "dbStructure": true in ${pr.rel(pr.k('approvals.json'))}`,
    );
    return 1;
  }
  const t = target(pr);
  if (opt.write) {
    const on = protectedBranch(pr.repo);
    if (on && !opt.force) fail(`The test repository is on ${on}. Create a branch first, or use --force`);
  }
  const wanted = names
    ? new Map(names.split(',').map((n) => [n.trim().toUpperCase(), 'named by you']))
    : neededNames(pr);
  if (!opt.replace)
    for (const n of [...wanted.keys()]) if (!t.fresh && routineObject(pr.init, n)) wanted.delete(n);
  if (!wanted.size) {
    console.log('Everything that the service uses is in the init schema already.');
    return 0;
  }
  const connection = await connect(server, name, pr.cfg.dbTool, pr.cfg.dbDdl);
  const catalog = new Catalog(connection, {
    log: (m) => process.stderr.isTTY && process.stderr.write(`\r${m}   `),
  });
  try {
    const p = new Pull(pr, catalog);
    if (opt.replace) p.inInit = (n) => !wanted.has(n) && Boolean(p.init.find(n));
    await p.explore(wanted);
    if (opt.write) await p.sources();
    if (process.stderr.isTTY) process.stderr.write('\n');
    const count = {};
    for (const o of p.objects.values()) for (const k of o.types) count[k] = (count[k] || 0) + 1;
    console.log(
      `${wanted.size} names in use, ${p.objects.size} objects with everything they need: ${
        Object.entries(count)
          .sort()
          .map(([k, v]) => `${v} ${k}`)
          .join(', ') || 'none'
      }`,
    );
    if (p.missing.length) console.log(`WARN  not found or not visible: ${some(p.missing.map(([n]) => n))}`);
    const { kinds } = otherDatabases(pr.java);
    if (p.missing.length && kinds.length)
      console.log(
        `note  the service also uses ${kinds.join(' and ')}. These names may belong there, not to Oracle`,
      );
    if (p.ignored.size) console.log(`note  left out by "dbIgnore": ${some([...p.ignored])}`);
    if (opt.write) p.notes.push(...p.inspect());
    const notes = uniq([...p.notes, ...catalog.notes]);
    notes.slice(0, 12).forEach((n) => console.log(`WARN  ${n}`));
    if (notes.length > 12) console.log(`WARN  ${notes.length - 12} more in the report`);
    console.log(`READ  ${pr.rel(report(pr, p))}`);
    if (!opt.write) {
      console.log(
        `\nNothing written yet. ${t.fresh ? `The folder ${t.rel} will be created` : `They will be added to ${t.rel}`} in the test repository.\nRUN  ${pr.cmd(`schema pull${names ? ` ${names}` : ''} --write`)}`,
      );
      return 0;
    }
    const r = addObjects(pr, p.sql, { replace: Boolean(opt.replace), grants: [...p.grants].sort() });
    console.log(`Added ${r.added.length} files to ${r.rel}`.replace('files', r.file ? 'objects' : 'files'));
    if (r.kept.length)
      console.log(
        `kept    ${some(r.kept)}: they exist already and differ. To replace one: schema pull <name> --replace --write`,
      );
    if (r.file && p.grants.size)
      console.log(`WARN  the database user of the tests needs: ${some([...p.grants])}`);
    return p.missing.length ? 1 : 0;
  } finally {
    connection.close();
  }
}

module.exports = { neededNames, Pull, pull };
