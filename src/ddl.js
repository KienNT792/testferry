'use strict';
const { blankSql, closeParen, splitTop, objName } = require('./sql');

// Finds the expressions in the DDL of a table, its indexes or a view: defaults, virtual columns, checks, columns of
// unique indexes, and the text of a view. Everything else comes from the dictionary.

const NAME = '(?:"[^"]+"|[\\w$#]+)';
// The end of a default: the next word outside of brackets that belongs to the column again.
const AFTER =
  /\s(?:NOT\s+NULL|NULL|ENABLE|DISABLE|CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|REFERENCES|VISIBLE|INVISIBLE|COLLATE|ENCRYPT)\b/gi;
function endOfDefault(blank, from) {
  const first = from + (/^\s*\S+/.exec(blank.slice(from)) || [''])[0].length;
  AFTER.lastIndex = first;
  for (let m = AFTER.exec(blank); m; m = AFTER.exec(blank)) {
    let depth = 0;
    for (let i = from; i < m.index; i++) depth += blank[i] === '(' ? 1 : blank[i] === ')' ? -1 : 0;
    if (depth === 0) return m.index;
  }
  return blank.length;
}
const exact = (n) => (n.startsWith('"') ? n.slice(1, -1) : n.toUpperCase());

function readDdl(text) {
  const out = { defaults: new Map(), checks: new Map(), indexes: new Map(), view: '' };
  const blank = blankSql(text);
  const clean = blankSql(text, true);
  const table = /\bCREATE\s+(?:GLOBAL\s+TEMPORARY\s+|PRIVATE\s+TEMPORARY\s+)?TABLE\b[^(]*\(/i.exec(blank);
  if (table) {
    const open = table.index + table[0].length - 1;
    const close = closeParen(blank, open);
    for (const [raw, b] of splitTop(clean.slice(open + 1, close), blank.slice(open + 1, close))) {
      const name = new RegExp(`^${NAME}`).exec(raw);
      if (!name) continue;
      const virtual = /\bAS\s*\(/i.exec(b);
      if (virtual && /\bGENERATED\b|\bVIRTUAL\b/i.test(b)) {
        const a = virtual.index + virtual[0].length - 1;
        out.defaults.set(exact(name[0]), raw.slice(a + 1, closeParen(b, a)).trim());
        continue;
      }
      const m =
        /\bDEFAULT\s+(?:ON\s+NULL\s+(?:FOR\s+INSERT\s+(?:ONLY|AND\s+UPDATE)\s+)?)?(?!AS\s+IDENTITY)/i.exec(b);
      if (!m || /\bAS\s+IDENTITY\b/i.test(b) || /^(CONSTRAINT|CHECK)\b/i.test(b)) continue;
      const from = m.index + m[0].length;
      out.defaults.set(exact(name[0]), raw.slice(from, endOfDefault(b, from)).trim());
    }
  }
  for (const m of blank.matchAll(new RegExp(`\\bCONSTRAINT\\s+(${NAME})\\s+CHECK\\s*\\(`, 'gi'))) {
    const a = m.index + m[0].length - 1;
    out.checks.set(exact(m[1]), clean.slice(a + 1, closeParen(blank, a)).trim());
  }
  for (const m of blank.matchAll(
    new RegExp(
      `\\bCREATE\\s+UNIQUE\\s+INDEX\\s+(${NAME}(?:\\s*\\.\\s*${NAME})?)\\s+ON\\s+${NAME}(?:\\s*\\.\\s*${NAME})?\\s*\\(`,
      'gi',
    ),
  )) {
    const a = m.index + m[0].length - 1;
    const b = closeParen(blank, a);
    out.indexes.set(
      objName(m[1]),
      splitTop(clean.slice(a + 1, b), blank.slice(a + 1, b)).map(([x]) => x.replace(/\s+(ASC|DESC)$/i, '')),
    );
  }
  const view = new RegExp(`\\bCREATE\\b[^;]*?\\bVIEW\\s+${NAME}(?:\\s*\\.\\s*${NAME})?\\s*`, 'i').exec(blank);
  if (view) {
    let at = view.index + view[0].length;
    if (blank[at] === '(') at = closeParen(blank, at) + 1;
    const as = /\bAS\s/i.exec(blank.slice(at));
    if (as)
      out.view = text
        .slice(at + as.index + as[0].length)
        .trim()
        .replace(/\s*[;/]\s*$/, '');
  }
  return out;
}

module.exports = { readDdl };
