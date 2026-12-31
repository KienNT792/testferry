'use strict';
const { uniq, fail } = require('./util');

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

class Catalog {
  constructor(connection, { log = () => {} } = {}) {
    this.connection = connection;
    this.log = log;
    this.calls = 0;
    this.page = 500;
  }
  async rows(kind, spec) {
    const pieces = [];
    let total = null;
    while (total === null || pieces.length < total) {
      const from = pieces.length + 1;
      this.calls++;
      const answer = await this.connection.query(wrap(kind, spec, from, from + this.page - 1));
      const got = new Map([...answer.matchAll(MARK)].map((m) => [Number(m[1]), m]));
      const error = /\b(ORA|SP2|PLS)-\d{4,5}[^\n"]*/.exec(answer);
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
    for (const part of chunk(
      uniq(names).filter((n) => NAME.test(n)),
      size,
    ))
      out.push(...(await this.rows(kind, spec(list(part), part))));
    return out;
  }
  // Columns of the type LONG can be read in plain SQL only through XML. The last column is the long one.
  async long(kind, names, view, columns, where, size = 20) {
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
    return this.long(
      'DEFAULTS',
      tables,
      'ALL_TAB_COLS',
      ['OWNER', 'TABLE_NAME', 'COLUMN_NAME', 'DATA_DEFAULT'],
      (l) => `DEFAULT_LENGTH > 0 AND TABLE_NAME IN (${l})`,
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
        'DELETE_RULE',
        'STATUS',
      ],
      from: `ALL_CONSTRAINTS WHERE CONSTRAINT_TYPE IN ('P', 'U', 'R', 'C') AND TABLE_NAME IN (${l})`,
      order: 'OWNER, TABLE_NAME, CONSTRAINT_TYPE, CONSTRAINT_NAME',
    }));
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
  checks(tables) {
    return this.long(
      'CHECKS',
      tables,
      'ALL_CONSTRAINTS',
      ['OWNER', 'CONSTRAINT_NAME', 'SEARCH_CONDITION'],
      (l) => `CONSTRAINT_TYPE = 'C' AND TABLE_NAME IN (${l})`,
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
    return this.long(
      'EXPRESSIONS',
      tables,
      'ALL_IND_EXPRESSIONS',
      ['TABLE_OWNER', 'INDEX_NAME', 'COLUMN_POSITION', 'COLUMN_EXPRESSION'],
      (l) => `TABLE_NAME IN (${l})`,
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
      'VIEWS',
      names,
      'ALL_VIEWS',
      ['OWNER', 'VIEW_NAME', 'TEXT'],
      (l) => `VIEW_NAME IN (${l})`,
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

module.exports = { Catalog, SYSTEM, NAME, wrap, plain };
