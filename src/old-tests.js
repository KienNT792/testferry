'use strict';
const { uniq } = require('./util');
const { closeParen, splitTop } = require('./sql');
const { strings } = require('./java');

const isTest = (m) => /@(Test|ParameterizedTest|RepeatedTest)\b/.test(m.annotations);
function withHelpers(java, m, seen = new Set()) {
  if (seen.has(m) || seen.size > 15) return [];
  seen.add(m);
  const out = [m];
  for (const x of m.skel.matchAll(/(?<![\w.])(\w+)\s*\(/g))
    for (const h of m.type.methods)
      if (h.name === x[1] && h !== m && !isTest(h)) out.push(...withHelpers(java, h, seen));
  return uniq(out);
}
function literal(s) {
  s = s
    .trim()
    .replace(/^(?:equalTo|is|eq)\s*\(([\s\S]*)\)$/, '$1')
    .trim();
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(s);
  if (m) return m[1].replace(/\\(.)/g, '$1');
  if (/^-?\d+(\.\d+)?[lLfFdD]?$/.test(s)) return parseFloat(s);
  if (s === 'true' || s === 'false') return s === 'true';
  if (s === 'null' || s === 'nullValue()') return null;
  return undefined;
}
// Every assertion of a test method. kind: code, field (path + value) or other.
function assertions(java, methods) {
  const out = [];
  for (const m of methods) {
    let a = 0;
    let d = 0;
    for (let i = 0; i <= m.skel.length; i++) {
      const c = m.skel[i];
      if (c === '(') d++;
      else if (c === ')') d--;
      else if (i === m.skel.length || ((c === ';' || c === '{' || c === '}') && d === 0)) {
        const code = m.body.slice(a, i);
        const sk = m.skel.slice(a, i);
        a = i + 1;
        const text = (t) => t.replace(/\s+/g, ' ').trim();
        const then = sk.search(/\.then\s*\(\s*\)/);
        if (then >= 0)
          for (const x of sk.matchAll(/\.(statusCode|body|header|contentType|cookie|time|spec)\s*\(/g)) {
            if (x.index < then) continue;
            const q = closeParen(sk, x.index + x[0].length - 1);
            const args = splitTop(
              code.slice(x.index + x[0].length, q),
              sk.slice(x.index + x[0].length, q),
            ).map((y) => y[0]);
            if (x[1] === 'statusCode')
              out.push({
                kind: 'code',
                value: literal(args[0] || ''),
                text: text(code.slice(x.index, q + 1)),
              });
            else if (x[1] === 'body' && args.length % 2 === 0)
              for (let k = 0; k < args.length; k += 2) {
                const v = literal(args[k + 1]);
                const p = literal(args[k]);
                out.push({
                  kind: v !== undefined && typeof p === 'string' ? 'field' : 'other',
                  path: p,
                  value: v,
                  text: text(`.body(${args[k]}, ${args[k + 1]})`),
                });
              }
            else out.push({ kind: 'other', text: text(code.slice(x.index, q + 1)) });
          }
        else {
          const x = /(?:^|[^\w.])((?:\w+\.)*(?:assert\w*|verify\w*|expect\w*))\s*\(/.exec(sk);
          if (!x || /^\s*(public|private|protected)\b/.test(sk)) continue;
          const o = x.index + x[0].length - 1;
          const args = splitTop(code.slice(o + 1, closeParen(sk, o)), sk.slice(o + 1, closeParen(sk, o))).map(
            (y) => y[0],
          );
          const vals = args.map(literal);
          const n = vals.find((v) => typeof v === 'number' && v >= 100 && v < 600 && Number.isInteger(v));
          const status = n !== undefined && (/status|code/i.test(code) || /^\w*verify\w*$/i.test(x[1]));
          const jp = /(?:jsonPath\(\)\s*\.|path\s*\(|\.get\w*\s*\()\s*(?:get\w*\s*\(\s*)?"([^"]+)"/.exec(
            code,
          );
          const eq = /\.isEqualTo\s*\(/.exec(sk);
          const v = eq
            ? literal(code.slice(eq.index + eq[0].length, closeParen(sk, eq.index + eq[0].length - 1)))
            : /assertEquals/.test(x[1]) && args.length === 2
              ? vals.find((y) => y !== undefined)
              : /assertThat/.test(x[1]) && args.length === 2
                ? vals[1]
                : undefined;
          if (status) {
            out.push({ kind: 'code', value: n, text: text(code) });
            if (/^\w*verify\w*$/i.test(x[1]) && args.length > 1)
              out.push({ kind: 'other', text: `body of ${text(code)}` });
          } else if (jp && v !== undefined)
            out.push({ kind: 'field', path: jp[1], value: v, text: text(code) });
          else out.push({ kind: 'other', text: text(code) });
        }
      }
    }
  }
  return out;
}
function oldTests(pr, e, only) {
  const re = new RegExp(
    `(^|[/}])${e.path
      .replace(/^\//, '')
      .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
      .replace(/\\?\{[^}]*\\?\}/g, '[^/?]+')}/?(\\?.*)?$`,
    'i',
  );
  const j = pr.tests;
  const out = [];
  for (const t of j.types)
    if (!pr.generated.has(t.file))
      for (const m of t.methods.filter(isTest)) {
        if (only && !only.includes(t.name) && !only.includes(`${t.name}#${m.name}`)) continue;
        const ms = withHelpers(j, m);
        if (!only) {
          const calls = ms
            .flatMap((h) =>
              [...h.skel.matchAll(new RegExp(`\\.\\s*${e.verb}\\s*\\(`, 'gi'))].map((x) => {
                const o = x.index + x[0].length - 1;
                const a = splitTop(
                  h.body.slice(o + 1, closeParen(h.skel, o)),
                  h.skel.slice(o + 1, closeParen(h.skel, o)),
                )[0];
                return a ? j.str(a[0], h.type, 0, '{x}') : '';
              }),
            )
            .filter((s) => s.includes('/'));
          const all = calls.length
            ? calls
            : ms.flatMap((h) =>
                strings(h.body).concat(
                  [...h.skel.matchAll(/\b([A-Z][\w]*\.)?([A-Z][A-Z\d_]{2,})\b/g)].map((x) => j.str(x[0], t)),
                ),
              );
          if (
            !all.some((s) => re.test(s)) ||
            !new RegExp(`\\.\\s*${e.verb}\\s*\\(|\\b${e.verb}\\b`, 'i').test(ms.map((h) => h.skel).join('\n'))
          )
            continue;
        }
        out.push({
          key: `${t.name}#${m.name}`,
          file: t.file,
          line: m.line,
          methods: ms,
          asserts: assertions(j, ms),
        });
      }
  return out;
}
const at = (body, p) =>
  p
    .replace(/\[(\w+)\]/g, '.$1')
    .split('.')
    .filter(Boolean)
    .reduce((v, k) => (v === null || v === undefined ? undefined : k === 'size()' ? v.length : v[k]), body);
const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);

module.exports = { isTest, withHelpers, literal, assertions, oldTests, at, same };
