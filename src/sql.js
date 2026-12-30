'use strict';
const { read, isDir, uniq, lineOf, walk } = require('./util');

// Blanks comments and string contents. The result has the same length as the input.
function blankSql(t, keepStrings) {
  const o = t.split('');
  const st = (a, b) => {
    if (!keepStrings) sp(a, b);
  };
  const sp = (a, b) => {
    for (let k = a; k < b; k++) if (o[k] !== '\n') o[k] = ' ';
  };
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '-' && t[i + 1] === '-') {
      let e = t.indexOf('\n', i);
      if (e < 0) e = t.length;
      sp(i, e);
      i = e;
    } else if (t[i] === '/' && t[i + 1] === '*') {
      let e = t.indexOf('*/', i + 2);
      e = e < 0 ? t.length : e + 2;
      sp(i, e);
      i = e - 1;
    } else if (/[qQ]/.test(t[i]) && t[i + 1] === "'" && !/[\w$#]/.test(t[i - 1] || ' ')) {
      const close = { '[': ']', '(': ')', '{': '}', '<': '>' }[t[i + 2]] || t[i + 2];
      let e = t.indexOf(close + "'", i + 3);
      e = e < 0 ? t.length : e + 2;
      st(i + 2, e - 1);
      i = e - 1;
    } else if (t[i] === "'") {
      let e = i + 1;
      while (e < t.length && (t[e] !== "'" || t[e + 1] === "'")) e += t[e] === "'" ? 2 : 1;
      st(i + 1, e);
      i = e;
    }
  }
  return o.join('');
}
const objName = (n) => n.replace(/"/g, '').split('.').pop().toUpperCase();
function closeParen(s, i) {
  let d = 0;
  for (; i < s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')' && --d === 0) return i;
  }
  return s.length;
}
function splitTop(raw, blank) {
  const out = [];
  let d = 0;
  let a = 0;
  for (let i = 0; i <= blank.length; i++) {
    if (blank[i] === '(') d++;
    else if (blank[i] === ')') d--;
    else if (i === blank.length || (blank[i] === ',' && d === 0)) {
      out.push([raw.slice(a, i).trim(), blank.slice(a, i).trim()]);
      a = i + 1;
    }
  }
  return out.filter((x) => x[1]);
}
const CREATE =
  /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:NON)?EDITIONABLE\s+)?(?:(?:GLOBAL|PRIVATE)\s+TEMPORARY\s+|PUBLIC\s+|UNIQUE\s+|BITMAP\s+|FORCE\s+|MATERIALIZED\s+)*(TABLE|VIEW|SEQUENCE|INDEX|SYNONYM|PROCEDURE|FUNCTION|TRIGGER|PACKAGE\s+BODY|PACKAGE|TYPE\s+BODY|TYPE)\s+((?:"[^"]+"|[\w$#]+)(?:\s*\.\s*(?:"[^"]+"|[\w$#]+))?)/gi;
const PLSQL = /^(PROCEDURE|FUNCTION|TRIGGER|PACKAGE|TYPE)/;

function addColumn(tab, raw, blank) {
  const m = /^("[^"]+"|[\w$#]+)\s*([\s\S]*)$/.exec(raw);
  if (!m) return;
  const b = blank.slice(blank.length - m[2].length);
  const type =
    (/^[A-Z][\w ]*?(?:\s*\([^)]*\))?(?=\s+(?:DEFAULT|NOT|NULL|CONSTRAINT|PRIMARY|UNIQUE|REFERENCES|GENERATED|ENABLE|CHECK)\b|\s*$)/i.exec(
      b,
    ) || [b.split(/\s+/)[0]])[0]
      .trim()
      .toUpperCase();
  const col = {
    name: objName(m[1]),
    type,
    notNull: /\bNOT\s+NULL\b|\bPRIMARY\s+KEY\b/i.test(b),
    auto: /\bDEFAULT\b|\bGENERATED\b/i.test(b),
  };
  tab.columns = tab.columns.filter((c) => c.name !== col.name).concat(col);
  if (/\bPRIMARY\s+KEY\b/i.test(b)) tab.pk = [col.name];
  const r = /\bREFERENCES\s+([\w$#."]+)/i.exec(raw);
  if (r) tab.fks.push({ columns: [col.name], table: objName(r[1]) });
}
function addConstraint(tab, raw) {
  const list = (s) => s.split(',').map((x) => objName(x.trim()));
  let m = /PRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(raw);
  if (m) tab.pk = list(m[1]);
  m = /FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+([\w$#."]+)/i.exec(raw);
  if (m) tab.fks.push({ columns: list(m[1]), table: objName(m[2]) });
}
const isConstraint = (b) => /^(CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|SUPPLEMENTAL)\b/i.test(b);

function parseSql(text, file, objects = []) {
  const s = blankSql(text);
  const clean = blankSql(text, true);
  let last = 0;
  const starts = [...s.matchAll(CREATE)];
  starts.forEach((m) => {
    if (m.index < last) return;
    const kind = m[1].toUpperCase().replace(/\s+/g, ' ');
    const from = m.index + m[0].length;
    let end;
    if (PLSQL.test(kind)) {
      const slash = /^[ \t]*\/[ \t]*$/gm;
      slash.lastIndex = from;
      const x = slash.exec(s);
      const next = /^[ \t]*CREATE\s+(?:OR\s+REPLACE\s+)?/gim;
      next.lastIndex = from;
      const y = next.exec(s);
      end = Math.min(x ? x.index : text.length, y ? y.index : text.length);
    } else {
      end = s.indexOf(';', from);
      if (end < 0) end = text.length;
    }
    last = end;
    const o = {
      kind,
      name: objName(
        text.slice(m.index, from).match(/((?:"[^"]+"|[\w$#]+)(?:\s*\.\s*(?:"[^"]+"|[\w$#]+))?)$/)[1],
      ),
      file,
      line: lineOf(text, m.index),
      text: text.slice(m.index, end).trim(),
      blank: s.slice(m.index, end),
    };
    if (kind === 'TABLE') {
      Object.assign(o, { columns: [], pk: [], fks: [] });
      const p = s.indexOf('(', from);
      if (p !== -1 && p < end && !/\bAS\s*$/i.test(s.slice(from, p))) {
        const q = closeParen(s, p);
        for (const [raw, b] of splitTop(clean.slice(p + 1, q), s.slice(p + 1, q)))
          isConstraint(b) ? addConstraint(o, raw) : addColumn(o, raw, b);
      }
    }
    objects.push(o);
  });
  for (const m of s.matchAll(
    /\bALTER\s+TABLE\s+((?:"[^"]+"|[\w$#]+)(?:\.(?:"[^"]+"|[\w$#]+))?)\s+ADD\s+([^;]*)/gi,
  )) {
    const tab = objects.filter((o) => o.kind === 'TABLE' && o.name === objName(m[1])).pop();
    if (!tab) continue;
    const a = m.index + m[0].length - m[2].length;
    let raw = clean.slice(a, a + m[2].length);
    let b = m[2];
    if (/^\s*\(/.test(b)) {
      const p = b.indexOf('(');
      const q = closeParen(b, p);
      raw = raw.slice(p + 1, q);
      b = b.slice(p + 1, q);
    }
    for (const [r, x] of splitTop(raw, b))
      isConstraint(x) ? addConstraint(tab, r) : addColumn(tab, r, x.trim());
  }
  return objects;
}
const RESERVED = /^(DUAL|SELECT|TABLE|SET|VALUES|WHERE|THE|LATERAL|ONLY|XMLTABLE|JSON_TABLE|UNNEST)$/;
// Tables named in a SQL text. Local names from WITH are left out.
function sqlTables(sql) {
  const s = blankSql(sql);
  const ctes = new Set(
    [...s.matchAll(/(?:\bWITH|,)\s+([\w$#]+)\s*(?:\([^)]*\)\s*)?AS\s*\(/gi)].map((m) => m[1].toUpperCase()),
  );
  const out = [];
  const id = '((?:"[^"]+"|[A-Za-z][\\w$#]*)(?:\\.(?:"[^"]+"|[\\w$#]+))?)';
  for (const m of s.matchAll(
    new RegExp(
      `\\b(?:FROM|JOIN|INSERT\\s+INTO|MERGE\\s+INTO|(?<!FOR\\s+)UPDATE)\\s+${id}(?=((?:\\s+(?:AS\\s+)?\\w+)?(?:\\s*,\\s*${id}(?:\\s+\\w+)?)*))`,
      'gi',
    ),
  )) {
    out.push(objName(m[1]));
    if (/^FROM/i.test(m[0]))
      for (const x of m[2].matchAll(new RegExp(`,\\s*${id}`, 'g'))) out.push(objName(x[1]));
  }
  return uniq(out).filter((n) => !RESERVED.test(n) && !ctes.has(n));
}
const normSql = (t) => {
  const b = blankSql(t);
  let r = '';
  for (let i = 0, q = false; i < t.length; i++) {
    if (t[i] === "'" && b[i] === "'") q = !q;
    r += q ? t[i] : b[i];
  }
  return r
    .toUpperCase()
    .replace(/"/g, '')
    .replace(/\b(NON)?EDITIONABLE\b/g, '')
    .replace(/\bCREATE (OR REPLACE )?/, '')
    .replace(/(PROCEDURE|FUNCTION|PACKAGE BODY|PACKAGE|TRIGGER|VIEW)\s+[\w$#]+\.(?=[\w$#])/, '$1 ')
    .replace(/\s+/g, '')
    .replace(/[;/]+$/, '');
};

class Schema {
  constructor(objects) {
    this.objects = objects;
    this.map = new Map();
    for (const o of objects) {
      const k = o.name;
      if (!this.map.has(k)) this.map.set(k, []);
      this.map.get(k).push(o);
    }
  }
  find(name, kind) {
    const l = (this.map.get(objName(name)) || []).filter((o) =>
      kind ? o.kind === kind : !/^(INDEX|SYNONYM)$/.test(o.kind),
    );
    return l[l.length - 1];
  }
  table(name) {
    return this.find(name, 'TABLE');
  }
}
const SQL_EXT = ['.sql', '.prc', '.fnc', '.pks', '.pkb', '.pck', '.tab', '.ddl', '.vw', '.trg', '.plsql'];
function loadSchema(target) {
  const objects = [];
  for (const f of isDir(target) ? walk(target, SQL_EXT) : [target]) parseSql(read(f), f, objects);
  return new Schema(objects);
}
function parameters(o) {
  const p = /^[\s\S]*?(?:PROCEDURE|FUNCTION)\s+[\w$#."]+\s*\(/i.exec(o.blank);
  if (!p) return '';
  const a = p[0].length - 1;
  return o.text.slice(a, closeParen(o.blank, a) + 1).replace(/\s+/g, ' ');
}
// Compares a program unit in the init file with the DB repository.
function verdict(o, db) {
  const ref = db.find(o.name, o.kind);
  if (ref && normSql(ref.text) === normSql(o.text)) return 'SAME';
  if (!/^(PROCEDURE|FUNCTION|PACKAGE BODY)$/.test(o.kind)) return ref ? 'DIFFERENT' : 'NOT IN DB';
  if (!sqlTables(o.text).length && !/\bEXECUTE\s+IMMEDIATE\b/i.test(o.blank)) return 'FAKE?';
  return ref ? 'DIFFERENT' : 'NOT IN DB';
}

module.exports = {
  blankSql,
  objName,
  closeParen,
  splitTop,
  CREATE,
  PLSQL,
  addColumn,
  addConstraint,
  isConstraint,
  parseSql,
  RESERVED,
  sqlTables,
  normSql,
  Schema,
  SQL_EXT,
  loadSchema,
  parameters,
  verdict,
};
