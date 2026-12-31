'use strict';
const { UserError, uniq, fail } = require('./util');
const { readDdl } = require('./ddl');

// Reads the structure of an Oracle schema from the views ALL_*. They show what the database user may use, and need no
// further rights. Only structure is read, never a row of a table.

const SYSTEM =
  /^(SYS|SYSTEM|XDB|MDSYS|MDDATA|CTXSYS|ORDSYS|ORDDATA|ORDPLUGINS|WMSYS|OLAPSYS|LBACSYS|DVSYS|DVF|OUTLN|DBSNMP|APPQOSSYS|GSMADMIN_INTERNAL|OJVMSYS|SI_INFORMTN_SCHEMA|AUDSYS|EXFSYS|FLOWS_FILES|APEX_\d+)$/;
const NAME = /^[A-Za-z][\w$#]*$/;
const SEP = '\x1f';
const PIECE = 450;
const list = (names) => names.map((n) => `'${n}'`).join(', ');
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// Each row comes back as hexadecimal text between marks. So it does not matter how a server prints a result, and a
// cut or a changed character is noticed. "kind" becomes the name of the column.
function wrap(kind, { fields, from, order, pieces = 10 }, first, last) {
  const text = fields.join(' || CHR(31) || ');
  return `SELECT 'TF.' || RN || '.' || C || '.' || R || '.' || P || '.' || N || '.' || RAWTOHEX(CONVERT(TO_CHAR(SUBSTR(T, (P - 1) * ${PIECE} + 1, ${PIECE})), 'AL32UTF8')) || '.' AS TF_${kind}
FROM (SELECT T, R, P, N, ROW_NUMBER() OVER (ORDER BY R, P) RN, COUNT(*) OVER () C
  FROM (SELECT T, R, CEIL(LENGTH(T) / ${PIECE}) N
    FROM (SELECT ${text} T, ROW_NUMBER() OVER (ORDER BY ${order || fields.join(', ')}) R FROM ${from}))
  JOIN (SELECT LEVEL P FROM DUAL CONNECT BY LEVEL <= ${pieces}) ON P <= N)
WHERE RN BETWEEN ${first} AND ${last}
ORDER BY RN`;
}
const MARK = /TF\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.([\dA-F]*)\./gi;

// Oracle does not always escape the text of a LONG. A bare "<" or "&" shows that it did not.
const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const plain = (t) =>
  /<|&(?!(lt|gt|amp|quot|apos|#\d+);)/.test(t)
    ? t
    : t.replace(/&(?:#(\d+)|(\w+));/g, (m, n, name) => (n ? String.fromCodePoint(Number(n)) : ENTITY[name]));

const LONG = /^(DEFAULTS|CHECKS|EXPRESSIONS|VIEWS)$/;
const REFUSED = /block|forbid|not allowed|not permitted|denied|refus|reject|keyword|read.?only/i;

class Catalog {
  constructor(connection, { log = () => {} } = {}) {
    this.connection = connection;
    this.log = log;
    this.calls = 0;
    this.page = 500;
    this.notes = [];
    this.texts = new Map();
  }
  // Differs between the databases.
  text(...args) {
    return wrap(...args);
  }
  isName(n) {
    return NAME.test(n);
  }
  async rows(kind, spec) {
    const pieces = [];
    let total = null;
    while (total === null || pieces.length < total) {
      const from = pieces.length + 1;
      this.calls++;
      const answer = await this.connection.query(this.text(kind, spec, from, from + this.page - 1));
      const got = new Map([...answer.matchAll(MARK)].map((m) => [Number(m[1]), m]));
      const error = /\b(ORA|SP2|PLS)-\d{4,5}[^\n"]*|\bERROR:\s[^\n"]*/.exec(answer);
      // A refusal does not always come as an error.
      if (
        !got.size &&
        !error &&
        /\b(block(ed)?|forbidden|not allowed|not permitted|denied|refused|rejected)\b/i.test(answer)
      )
        fail(`The MCP server refused a query (${kind}): ${answer.trim().slice(0, 200)}`);
      if (!got.size && error) fail(`The database refused a query (${kind}): ${error[0].slice(0, 200)}`);
      let n = 0;
      for (let m = got.get(from); m; m = got.get(from + n)) {
        total = Number(m[2]);
        pieces.push(m);
        n++;
      }
      if (!n) {
        if (total === null && !got.size && !/TF\.\d/.test(answer)) return [];
        // The server cut the first row. Ask for less.
        if (this.page === 1)
          fail(`The MCP server cuts long texts (${kind}). Raise its limit for the length of a result`);
        this.page = Math.max(1, Math.floor(this.page / 4));
      } else if (n < this.page && pieces.length < total) this.page = n;
    }
    const rows = [];
    for (const m of pieces) {
      const [, , , r, p, , hex] = m;
      (rows[r - 1] ??= [])[p - 1] = Buffer.from(hex, 'hex');
    }
    return rows.map((r) => Buffer.concat(r).toString('utf8').split(SEP));
  }
  // One query for each group of names, so that the text of a query stays short.
  async byName(kind, names, spec, size = 100) {
    const out = [];
    const all = uniq(names).filter((n) => this.isName(n));
    const refused = [];
    for (const part of chunk(all, size)) out.push(...(await this.part(kind, part, spec, refused)));
    // Every name was refused, so it is the query and not a name.
    if (refused.length && refused.length === all.length) throw refused[0].error;
    for (const { name } of refused)
      this.notes.push(`the MCP server refuses queries that name ${name}. Add this object by hand`);
    return out;
  }
  // Some servers refuse a query because of a word inside the name of one object. Then only this object is left out.
  async part(kind, names, spec, refused) {
    try {
      return await this.rows(kind, spec(list(names), names));
    } catch (e) {
      if (!(e instanceof UserError) || !REFUSED.test(e.message) || LONG.test(kind)) throw e;
      if (names.length === 1) {
        refused.push({ name: names[0], error: e });
        return [];
      }
      const half = Math.ceil(names.length / 2);
      const first = await this.part(kind, names.slice(0, half), spec, refused);
      return [...first, ...(await this.part(kind, names.slice(half), spec, refused))];
    }
  }
  // Columns of the type LONG can be read in plain SQL only through XML. The last column is the long one.
  async xml(kind, names, view, columns, where, size = 20) {
    const out = [];
    const key = columns.slice(0, -1).join(', ');
    const xml = await this.byName(
      kind,
      names,
      (l) => {
        const inner = `SELECT ${columns.join(', ')} FROM ${view} WHERE ${where(l)} ORDER BY ${key}`;
        return {
          fields: [`DBMS_XMLGEN.GETXML('${inner.replace(/'/g, "''")}')`],
          from: 'DUAL',
          order: '1',
          pieces: 5000,
        };
      },
      size,
    );
    for (const [text] of xml)
      for (const [, row] of text.matchAll(/<ROW>([\s\S]*?)<\/ROW>/g))
        out.push(
          columns.map((c) => plain((new RegExp(`<${c}>([\\s\\S]*)</${c}>`).exec(row) || ['', ''])[1])),
        );
    return out;
  }

  // Without DBMS_XMLGEN, which some servers refuse: other columns of the dictionary, then the DDL tool of the server.
  async long(first, second) {
    if (!this.noXml) {
      try {
        return await first();
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        this.noXml = true;
      }
    }
    return second();
  }
  async optional(rows) {
    try {
      return await rows();
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      return null;
    }
  }
  // The parts of the DDL that the dictionary shows only as LONG. Asked once for each object.
  async ddl(kind, owner, name) {
    const key = `${kind} ${owner}.${name}`;
    if (!this.texts.has(key)) {
      let text = '';
      if (this.connection.ddl) {
        this.calls++;
        text = (await this.optional(() => this.connection.ddl(kind, owner, name))) || '';
      }
      this.texts.set(key, readDdl(text));
    }
    return this.texts.get(key);
  }
  unknown(what) {
    this.notes.push(
      `${what} is not readable through this MCP server${this.connection.ddl ? '' : '. It has no tool that returns DDL, or "dbDdl" in config.json has to name it'}`,
    );
  }

  async session() {
    const [r] = await this.rows('SESSION', {
      fields: ["SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')", "'ok'"],
      from: 'DUAL',
    });
    if (!r || r[1] !== 'ok')
      fail('testferry cannot read the results of the MCP server. Does its tool return the rows of a query?');
    return r[0];
  }
  objects(names) {
    return this.byName('OBJECTS', names, (l) => ({
      fields: ['OWNER', 'OBJECT_NAME', 'OBJECT_TYPE', 'STATUS'],
      from: `ALL_OBJECTS WHERE OBJECT_NAME IN (${l}) AND OBJECT_TYPE IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW', 'SEQUENCE', 'PACKAGE', 'PACKAGE BODY', 'PROCEDURE', 'FUNCTION', 'TYPE', 'TYPE BODY', 'TRIGGER')`,
    }));
  }
  synonyms(names) {
    return this.byName('SYNONYMS', names, (l) => ({
      fields: ['OWNER', 'SYNONYM_NAME', 'TABLE_OWNER', 'TABLE_NAME', 'DB_LINK'],
      from: `ALL_SYNONYMS WHERE SYNONYM_NAME IN (${l})`,
    }));
  }
  dependencies(names) {
    return this.byName('DEPENDENCIES', names, (l) => ({
      fields: [
        'OWNER',
        'NAME',
        'TYPE',
        'REFERENCED_OWNER',
        'REFERENCED_NAME',
        'REFERENCED_TYPE',
        'REFERENCED_LINK_NAME',
      ],
      from: `ALL_DEPENDENCIES WHERE NAME IN (${l})`,
    }));
  }
  triggers(tables) {
    return this.byName('TRIGGERS', tables, (l) => ({
      fields: ['TABLE_OWNER', 'TABLE_NAME', 'OWNER', 'TRIGGER_NAME', 'STATUS'],
      from: `ALL_TRIGGERS WHERE TABLE_NAME IN (${l})`,
    }));
  }
  tables(tables) {
    return this.byName('TABLES', tables, (l) => ({
      fields: ['OWNER', 'TABLE_NAME', 'TEMPORARY', 'DURATION', 'PARTITIONED'],
      from: `ALL_TABLES WHERE TABLE_NAME IN (${l})`,
    }));
  }
  columns(tables) {
    return this.byName('COLUMNS', tables, (l) => ({
      fields: [
        'OWNER',
        'TABLE_NAME',
        'COLUMN_NAME',
        'DATA_TYPE',
        'DATA_TYPE_OWNER',
        'DATA_LENGTH',
        'CHAR_LENGTH',
        'CHAR_USED',
        'DATA_PRECISION',
        'DATA_SCALE',
        'NULLABLE',
        'VIRTUAL_COLUMN',
        'IDENTITY_COLUMN',
        'DEFAULT_ON_NULL',
      ],
      from: `ALL_TAB_COLS WHERE HIDDEN_COLUMN = 'NO' AND TABLE_NAME IN (${l})`,
      order: 'OWNER, TABLE_NAME, COLUMN_ID',
    }));
  }
  defaults(tables) {
    const names = ['OWNER', 'TABLE_NAME', 'COLUMN_NAME'];
    return this.long(
      () =>
        this.xml(
          'DEFAULTS',
          tables,
          'ALL_TAB_COLS',
          [...names, 'DATA_DEFAULT'],
          (l) => `DEFAULT_LENGTH > 0 AND TABLE_NAME IN (${l})`,
        ),
      async () => {
        const out = [];
        const rows = await this.byName('DEFAULT_COLUMNS', tables, (l) => ({
          fields: [...names, 'IDENTITY_COLUMN'],
          from: `ALL_TAB_COLS WHERE HIDDEN_COLUMN = 'NO' AND DEFAULT_LENGTH > 0 AND TABLE_NAME IN (${l})`,
        }));
        for (const [owner, table, column, identity] of rows) {
          if (identity === 'YES' || SYSTEM.test(owner)) continue;
          const text = (await this.ddl('TABLE', owner, table)).defaults.get(column);
          if (text === undefined) this.unknown(`the default of ${table}.${column}`);
          else out.push([owner, table, column, text]);
        }
        return out;
      },
    );
  }
  constraints(tables) {
    return this.byName('CONSTRAINTS', tables, (l) => ({
      fields: [
        'OWNER',
        'TABLE_NAME',
        'CONSTRAINT_NAME',
        'CONSTRAINT_TYPE',
        'GENERATED',
        'R_OWNER',
        'R_CONSTRAINT_NAME',
        "'NO ACTION'",
        'STATUS',
      ],
      from: `ALL_CONSTRAINTS WHERE CONSTRAINT_TYPE IN ('P', 'U', 'R', 'C') AND TABLE_NAME IN (${l})`,
      order: 'OWNER, TABLE_NAME, CONSTRAINT_TYPE, CONSTRAINT_NAME',
    }));
  }
  // Apart, because its name may look like a statement to a careful server.
  async deleteRules(tables) {
    return (
      (await this.optional(() =>
        this.byName('DELETE_RULES', tables, (l) => ({
          fields: ['OWNER', 'CONSTRAINT_NAME', 'DELETE_RULE'],
          from: `ALL_CONSTRAINTS WHERE CONSTRAINT_TYPE = 'R' AND DELETE_RULE <> 'NO ACTION' AND TABLE_NAME IN (${l})`,
        })),
      )) || []
    );
  }
  keys(names) {
    return this.byName('KEYS', names, (l) => ({
      fields: ['OWNER', 'CONSTRAINT_NAME', 'TABLE_NAME'],
      from: `ALL_CONSTRAINTS WHERE CONSTRAINT_TYPE IN ('P', 'U') AND CONSTRAINT_NAME IN (${l})`,
    }));
  }
  keyColumns(names) {
    return this.byName('KEY_COLUMNS', names, (l) => ({
      fields: ['OWNER', 'CONSTRAINT_NAME', 'COLUMN_NAME'],
      from: `ALL_CONS_COLUMNS WHERE CONSTRAINT_NAME IN (${l})`,
      order: 'OWNER, CONSTRAINT_NAME, POSITION',
    }));
  }
  // "constraints" are the rows of constraints(), for servers without DBMS_XMLGEN.
  checks(tables, constraints) {
    const names = ['OWNER', 'CONSTRAINT_NAME'];
    return this.long(
      () =>
        this.xml(
          'CHECKS',
          tables,
          'ALL_CONSTRAINTS',
          [...names, 'SEARCH_CONDITION'],
          (l) => `CONSTRAINT_TYPE = 'C' AND TABLE_NAME IN (${l})`,
        ),
      async () => {
        // Since Oracle 12.2. Longer conditions are cut there.
        const rows = await this.optional(() =>
          this.byName('CHECK_TEXTS', tables, (l) => ({
            fields: [...names, 'SEARCH_CONDITION_VC'],
            from: `ALL_CONSTRAINTS WHERE CONSTRAINT_TYPE = 'C' AND LENGTH(SEARCH_CONDITION_VC) < 3500 AND TABLE_NAME IN (${l})`,
          })),
        );
        const out = rows || [];
        const known = new Set(out.map((r) => `${r[0]}.${r[1]}`));
        for (const [owner, table, name, type, generated] of constraints) {
          if (type !== 'C' || known.has(`${owner}.${name}`)) continue;
          const d = await this.ddl('TABLE', owner, table);
          if (d.checks.has(name)) out.push([owner, name, d.checks.get(name)]);
          // A constraint without a name of its own is often only NOT NULL, which the columns show already.
          else if (generated === 'USER NAME') this.unknown(`the condition of ${name} on ${table}`);
        }
        return out;
      },
    );
  }
  indexes(tables) {
    return this.byName('INDEXES', tables, (l) => ({
      fields: ['I.TABLE_OWNER', 'I.TABLE_NAME', 'I.INDEX_NAME', 'C.COLUMN_NAME', 'C.COLUMN_POSITION'],
      from: `ALL_INDEXES I JOIN ALL_IND_COLUMNS C ON C.INDEX_OWNER = I.OWNER AND C.INDEX_NAME = I.INDEX_NAME WHERE I.UNIQUENESS = 'UNIQUE' AND I.INDEX_TYPE IN ('NORMAL', 'FUNCTION-BASED NORMAL') AND I.TABLE_NAME IN (${l})`,
      order: 'I.TABLE_OWNER, I.TABLE_NAME, I.INDEX_NAME, C.COLUMN_POSITION',
    }));
  }
  expressions(tables) {
    const names = ['TABLE_OWNER', 'INDEX_NAME', 'COLUMN_POSITION'];
    return this.long(
      () =>
        this.xml(
          'EXPRESSIONS',
          tables,
          'ALL_IND_EXPRESSIONS',
          [...names, 'COLUMN_EXPRESSION'],
          (l) => `TABLE_NAME IN (${l})`,
        ),
      async () => {
        const out = [];
        const rows = await this.byName('EXPRESSION_PLACES', tables, (l) => ({
          fields: ['E.TABLE_OWNER', 'E.INDEX_NAME', 'E.COLUMN_POSITION', 'E.TABLE_NAME'],
          from: `ALL_IND_EXPRESSIONS E JOIN ALL_INDEXES I ON I.OWNER = E.INDEX_OWNER AND I.INDEX_NAME = E.INDEX_NAME WHERE I.UNIQUENESS = 'UNIQUE' AND E.TABLE_NAME IN (${l})`,
        }));
        for (const [owner, index, position, table] of rows) {
          const l =
            (await this.ddl('TABLE', owner, table)).indexes.get(index) ||
            (await this.ddl('INDEX', owner, index)).indexes.get(index);
          if (l && l[position - 1]) out.push([owner, index, position, l[position - 1]]);
          else this.unknown(`the unique index ${index} on ${table}`);
        }
        return out;
      },
    );
  }
  sequences(names) {
    return this.byName('SEQUENCES', names, (l) => ({
      fields: [
        'SEQUENCE_OWNER',
        'SEQUENCE_NAME',
        'MIN_VALUE',
        'MAX_VALUE',
        'INCREMENT_BY',
        'CYCLE_FLAG',
        'CACHE_SIZE',
      ],
      from: `ALL_SEQUENCES WHERE SEQUENCE_NAME IN (${l})`,
    }));
  }
  views(names) {
    return this.long(
      () =>
        this.xml(
          'VIEWS',
          names,
          'ALL_VIEWS',
          ['OWNER', 'VIEW_NAME', 'TEXT'],
          (l) => `VIEW_NAME IN (${l})`,
          5,
        ),
      async () => {
        const out = [];
        const rows = await this.byName('VIEW_NAMES', names, (l) => ({
          fields: ['OWNER', 'VIEW_NAME', 'TEXT_LENGTH'],
          from: `ALL_VIEWS WHERE VIEW_NAME IN (${l})`,
        }));
        for (const [owner, name, length] of rows) {
          if (SYSTEM.test(owner)) continue;
          let text = '';
          // Since Oracle 12.2, for texts that fit into a VARCHAR2.
          if (Number(length) < 3900) {
            const r = await this.optional(() =>
              this.rows('VIEW_TEXT', {
                fields: ['TEXT_VC'],
                from: `ALL_VIEWS WHERE OWNER = '${owner}' AND VIEW_NAME = '${name}'`,
              }),
            );
            text = r && r.length ? r[0].join(SEP) : '';
          }
          if (!text) text = (await this.ddl('VIEW', owner, name)).view;
          if (text) out.push([owner, name, text]);
          else this.unknown(`the text of the view ${name}`);
        }
        return out;
      },
    );
  }
  async source(owner, name, type) {
    const rows = await this.rows('SOURCE', {
      fields: ['NVL(TEXT, CHR(10))'],
      from: `ALL_SOURCE WHERE OWNER = '${owner}' AND NAME = '${name}' AND TYPE = '${type}'`,
      order: 'LINE',
    });
    return rows.map((r) => r.join(SEP)).join('');
  }
}

module.exports = { chunk, Catalog, SYSTEM, NAME, wrap, plain };
