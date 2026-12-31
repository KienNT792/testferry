'use strict';
const { uniq } = require('./util');
const { sqlTables, blankSql, bodyOf } = require('./sql');
const { quoted, DIALECTS } = require('./dialect');
const { Pull } = require('./pull-oracle');

// The same as for Oracle with the catalog of PostgreSQL. Objects are followed by their number, because one name may
// stand for several functions. The code of a function is only a text for PostgreSQL, so its names are read from there.

const q = (n) => quoted(DIALECTS.postgres, n);
const KIND = {
  rel: {
    r: 'TABLE',
    p: 'TABLE',
    f: 'TABLE',
    v: 'VIEW',
    m: 'MATERIALIZED VIEW',
    S: 'SEQUENCE',
  },
  proc: { f: 'FUNCTION', w: 'FUNCTION', p: 'PROCEDURE' },
  type: { e: 'TYPE', d: 'TYPE', c: 'TYPE', r: 'TYPE' },
};
const REASON = {
  type: 'type of a column in',
  default: 'default in',
  check: 'check in',
  parent: 'parent of',
  trigger: 'trigger of',
  view: 'used by',
  index: 'index of',
};
// Extensions of the official image. Others need an image of their own.
const COMMON =
  /^(btree_gin|btree_gist|citext|cube|dblink|fuzzystrmatch|hstore|intarray|isn|lo|ltree|pg_trgm|pgcrypto|postgres_fdw|seg|tablefunc|unaccent|uuid-ossp|xml2)$/;
const BUILT_IN = /^(plpgsql|sql|internal|c)$/;
const text = (t) => t.trim().replace(/;$/, '');

class PgPull extends Pull {
  static link = /\bDBLINK\w*\s*\(/i;
  static dynamic = /\bEXECUTE\s+(?!(?:FUNCTION|PROCEDURE)\b)[('\w]/i;
  static longLines = false;
  constructor(...args) {
    super(...args);
    this.byId = new Map();
    this.extensions = new Map();
    this.code = new Map();
  }
  ref(o) {
    // The first schema of the search path needs no name in front.
    return o.owner === this.path[0] ? q(o.exact) : `${q(o.owner)}.${q(o.exact)}`;
  }
  file(o) {
    // Not every name in quotes is allowed as the name of a file.
    return (o.owner === this.path[0] ? o.exact : `${o.owner}.${o.exact}`).replace(/[\\/:*?"<>|']/g, '_');
  }
  // Chooses among objects of the same name in several schemas.
  choose(rows, schema) {
    const owners = uniq(rows.map((r) => r[0]));
    const wanted = schema || (this.pr.cfg.dbSchema || '').toLowerCase();
    const own =
      owners.find((o) => o.toLowerCase() === wanted.toLowerCase()) ||
      (schema ? '' : this.path.find((p) => owners.includes(p)) || (owners.length === 1 ? owners[0] : ''));
    return own ? rows.filter((r) => r[0] === own) : [];
  }
  async resolveNames(wanted) {
    if (!wanted.length) return [];
    const parts = (n) => (n.match(/"[^"]+"|[^."]+/g) || [n]).map((x) => x.replace(/"/g, '')).slice(-2);
    const rows = await this.catalog.named(wanted.map(([n]) => parts(n).pop().toUpperCase()));
    const out = [];
    for (const [full, why, optional] of wanted) {
      const p = parts(full);
      const name = p.pop().toUpperCase();
      const same = rows.filter((r) => r[1].toUpperCase() === name);
      const found = this.choose(same, p[0]);
      if (found.length) out.push(...found.map((row) => ({ row, why })));
      else if (same.length && !p[0]) {
        if (!optional)
          this.notes.push(
            `${name} exists in several schemas: ${uniq(same.map((r) => r[0])).join(', ')}. Set "dbSchema" in ${this.pr.conf}`,
          );
      } else if (!optional) this.missing.push([full, why]);
    }
    return out;
  }
  async explore(names) {
    const { schema, path } = await this.catalog.session();
    this.path = path.length ? path : [schema || 'public'];
    let next = await this.resolveNames([...names].map(([n, why]) => [n, why, why === OPTIONAL]));
    while (next.length) {
      const fresh = [];
      const rows = [];
      for (const { row, why, light = false } of next) {
        const [owner, exact, sort, number, letter, extension] = row;
        // The type of a row of a table comes with the table.
        if (letter.startsWith('rel ')) {
          rows.push([letter.split(' '), why]);
          continue;
        }
        const known = this.byId.get(number);
        if (known && (light || !known.light)) continue;
        if (extension) {
          this.extensions.set(extension, owner);
          continue;
        }
        const name = exact.toUpperCase();
        const type = KIND[sort][letter];
        // A base type belongs to an extension or to code in C.
        if (!type) continue;
        if (this.inInit(name)) continue;
        if (this.ignore.some((r) => r.test(name))) {
          this.ignored.add(name);
          continue;
        }
        const o = { owner, exact, name, sort, number, letter, types: [type], why, light };
        this.byId.set(number, o);
        this.objects.set(number, o);
        fresh.push(o);
      }
      this.catalog.log(`${this.objects.size} objects found`);
      next = fresh.length ? await this.expand(fresh) : [];
      for (const row of rows.length ? await this.catalog.numbered(rows.map((r) => r[0])) : [])
        next.push({ row, why: rows.find((r) => r[0][1] === row[3])[1] });
    }
    for (const [name, owner] of this.extensions)
      if (!COMMON.test(name) && !BUILT_IN.test(name))
        this.notes.push(`the schema needs the extension ${name} (in ${owner}). The image has to contain it`);
    this.structure();
  }
  async expand(fresh) {
    const refs = new Map();
    const add = (kind, number, why, light = false) => {
      const key = `${kind} ${number}`;
      if (!refs.has(key) || !light) refs.set(key, { kind, number, why, light });
    };
    const of = (sort) => fresh.filter((o) => o.sort === sort);
    const from = (number) => this.byId.get(number);
    const relations = of('rel').filter((o) => o.letter !== 'S');
    for (const [a, kind, b, why] of await this.catalog.references(relations.map((o) => o.number))) {
      const o = from(a);
      // A parent is only there for the foreign key. Its triggers would lead to more and more tables.
      if (why === 'trigger' && o.light) continue;
      add(kind, b, `${REASON[why]} ${o.name}`, why === 'parent' || o.light);
    }
    for (const [a, kind, b] of await this.catalog.typeReferences(of('type').map((o) => o.number)))
      add(kind, b, `used by ${from(a).name}`);
    const byName = [];
    for (const [number, language, late, types, code] of await this.catalog.routines(
      of('proc').map((o) => o.number),
    )) {
      const o = from(number);
      this.code.set(number, code);
      o.late = Number(late) > 0;
      if (!/^(sql|plpgsql)$/.test(language)) {
        this.notes.push(`${o.name} is written in ${language}. The image needs this language`);
        continue;
      }
      for (const t of types.split(',')) add('type', t, `signature of ${o.name}`);
      const body = bodyOf(code) || code;
      const blank = blankSql(body);
      const own = new Set(
        [...blank.matchAll(/\bTEMP(?:ORARY)?\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)/gi)].map((m) =>
          m[1].toUpperCase(),
        ),
      );
      const why = `used by ${o.name}`;
      const names = new Map();
      const see = (n, optional) => {
        if (!own.has(n.replace(/"/g, '').toUpperCase())) names.set(n, optional && names.get(n) !== false);
      };
      const NAMED = '((?:(?:"[^"]+"|\\w+)\\s*\\.\\s*)?(?:"[^"]+"|\\w+))';
      for (const re of [
        `\\b(?:FROM|JOIN|INTO|UPDATE)\\s+(?:ONLY\\s+)?${NAMED}`,
        `(?<![\\w."])${NAMED}\\s*%\\s*ROWTYPE\\b`,
        `(?<![\\w."])${NAMED}\\s*\\(`,
      ])
        for (const m of blank.matchAll(new RegExp(re, 'gi'))) see(m[1].replace(/\s*\.\s*/, '.'), true);
      for (const n of sqlTables(body)) see(n, true);
      for (const m of body.matchAll(/\b(?:NEXTVAL|CURRVAL|SETVAL)\s*\(\s*'([\w."]+)'/gi)) see(m[1], false);
      for (const [n, optional] of names) byName.push([n, why, optional]);
      // A table that nobody can find, or a variable: only a person can tell.
      const tables = sqlTables(body).filter((n) => !own.has(n));
      if (tables.length) this.inBodies.push([o.name, tables]);
    }
    const open = [...refs.values()].filter((r) => {
      const known = this.byId.get(r.number);
      return !known || (known.light && !r.light);
    });
    const rows = await this.catalog.numbered(open.map((r) => [r.kind, r.number]));
    return [
      ...rows.map((row) => ({ row, ...refs.get(`${row[2]} ${row[3]}`) })),
      ...(await this.resolveNames(byName)),
    ];
  }
  structure() {
    const have = new Set([...this.objects.values()].map((o) => o.name));
    for (const [name, tables] of this.inBodies) {
      const lost = tables.filter((n) => !have.has(n) && !this.inInit(n) && !this.ignored.has(n));
      if (lost.length)
        this.notes.push(
          `${name} names ${lost.slice(0, 6).join(', ')}, which testferry does not find. A variable, or a table that is missing`,
        );
    }
  }
  // All of the SQL. Reading the texts needs one query for each kind of object, so it waits until they are written.
  async sources() {
    const c = this.catalog;
    const all = [...this.objects.values()];
    const ids = (type) => all.filter((o) => o.types[0] === type).map((o) => o.number);
    const of = (number) => this.byId.get(number);
    const group = (rows) => {
      const m = new Map();
      for (const r of rows) m.set(r[0], [...(m.get(r[0]) || []), r]);
      return m;
    };
    const put = (kind, name, sql, place) =>
      this.sql.push({ kind, name, text: sql, ...(place ? { place } : {}) });
    this.sql = [];

    for (const s of uniq([...all.map((o) => o.owner), ...this.path, ...this.extensions.values()]))
      if (!/^(public|pg_catalog)$/.test(s))
        put('SCHEMA', s, `CREATE SCHEMA IF NOT EXISTS ${q(s)}`, '00-schemas');
    if (this.path.join() !== 'public') {
      const path = this.path.map(q).join(', ');
      put(
        'SETTING',
        'search_path',
        `SET search_path TO ${path};\nALTER ROLE CURRENT_USER SET search_path TO ${path}`,
        '01-settings',
      );
    }
    for (const [name, owner] of this.extensions)
      if (!BUILT_IN.test(name))
        put(
          'EXTENSION',
          name,
          `CREATE EXTENSION IF NOT EXISTS ${q(name)}${owner === 'pg_catalog' ? '' : ` WITH SCHEMA ${q(owner)}`}`,
          '02-extensions',
        );
    for (const [number, letter, definition] of await c.types(ids('TYPE'))) {
      const o = of(number);
      if (letter === 'e') put('TYPE', this.file(o), `CREATE TYPE ${this.ref(o)} AS ENUM (${definition})`);
      else if (letter === 'd') put('TYPE', this.file(o), `CREATE DOMAIN ${this.ref(o)} AS ${definition}`);
      else if (letter === 'c') put('TYPE', this.file(o), `CREATE TYPE ${this.ref(o)} AS (${definition})`);
      else this.notes.push(`the type ${o.name} is a range. Write it by hand`);
    }
    for (const [number, type, start, step, min, max, cache, cycle] of await c.sequences(ids('SEQUENCE'))) {
      const o = of(number);
      // The current value is data of the shared environment. Tests begin at the start.
      put(
        'SEQUENCE',
        this.file(o),
        `CREATE SEQUENCE ${this.ref(o)} AS ${type} START WITH ${start} INCREMENT BY ${step} MINVALUE ${min} MAXVALUE ${max} CACHE ${cache}${cycle === 'true' ? ' CYCLE' : ''}`,
      );
    }
    const tables = ids('TABLE');
    const columns = group(await c.columns(tables));
    const constraints = group(await c.constraints(tables));
    const indexes = group(await c.indexes(tables));
    for (const number of tables) {
      const o = of(number);
      if (o.letter === 'p') this.notes.push(`${o.name} is partitioned. It becomes a plain table`);
      if (o.letter === 'f') this.notes.push(`${o.name} lies in another database. It becomes a plain table`);
      const cons = constraints.get(number) || [];
      const lines = [
        ...(columns.get(number) || []).map((r) => this.column(r)),
        ...cons.filter((r) => r[2] !== 'f').map((r) => `CONSTRAINT ${q(r[1])} ${r[4]}`),
      ];
      const extra = (indexes.get(number) || []).map((r) =>
        // An index of a partitioned table is written with ONLY.
        text(r[1]).replace(/\bON ONLY\b/, 'ON'),
      );
      put(
        'TABLE',
        this.file(o),
        [`CREATE TABLE ${this.ref(o)} (\n  ${lines.join(',\n  ')}\n)`, ...extra].join(';\n'),
      );
      const fks = cons.filter(
        (r) => r[2] === 'f' && (this.byId.has(r[3]) || r[3] === number || !this.isIgnored(r[4])),
      );
      if (fks.length)
        put(
          'FOREIGN KEY',
          this.file(o),
          fks.map((r) => `ALTER TABLE ${this.ref(o)} ADD CONSTRAINT ${q(r[1])} ${r[4]}`).join(';\n'),
        );
    }
    // Functions of the same name go into one file, so that none replaces the other.
    const routines = new Map();
    for (const o of all.filter((x) => x.sort === 'proc')) {
      const key = this.file(o);
      const r = routines.get(key) || { o, texts: [], late: false };
      r.texts.push(text(this.code.get(o.number) || ''));
      r.late ||= o.late;
      routines.set(key, r);
    }
    for (const [name, { o, texts, late }] of routines)
      // A default or a check may call a function, so it comes before the tables, unless its signature names one.
      put(o.types[0], name, texts.filter(Boolean).join(';\n\n'), late ? '70-routines' : '25-routines');
    for (const [number, definition] of await c.views([...ids('VIEW'), ...ids('MATERIALIZED VIEW')])) {
      const o = of(number);
      put(
        'VIEW',
        this.file(o),
        `CREATE ${o.letter === 'm' ? 'MATERIALIZED VIEW' : 'OR REPLACE VIEW'} ${this.ref(o)} AS\n${text(definition)}`,
      );
    }
    const triggers = group(await c.triggers(tables.filter((n) => !of(n).light)));
    for (const [number, rows] of triggers)
      put('TRIGGER', this.file(of(number)), rows.map((r) => text(r[2])).join(';\n'));
  }
  isIgnored(definition) {
    const parent = (/REFERENCES\s+(?:ONLY\s+)?([\w."$]+)/.exec(definition) || [])[1] || '';
    const name = parent.replace(/"/g, '').split('.').pop();
    return !this.inInit(name.toUpperCase());
  }
  column([, name, type, notNull, identity, generated, collation, value]) {
    const head = `${q(name)} ${type}${collation ? ` COLLATE ${collation}` : ''}`;
    if (generated)
      return `${head} GENERATED ALWAYS AS (${value}) ${generated === 'v' ? 'VIRTUAL' : 'STORED'}`;
    const must = notNull === 'true' ? ' NOT NULL' : '';
    if (identity) return `${head} GENERATED ${identity === 'a' ? 'ALWAYS' : 'BY DEFAULT'} AS IDENTITY${must}`;
    return `${head}${value ? ` DEFAULT ${value}` : ''}${must}`;
  }
}
// A call in the SQL of the service may be a function of PostgreSQL itself. Then nothing is missing.
const OPTIONAL = 'function in a query';

module.exports = { PgPull, OPTIONAL };
