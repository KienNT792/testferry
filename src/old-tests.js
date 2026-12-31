'use strict';
const { uniq } = require('./util');
const { closeParen, splitTop } = require('./sql');
const { strings, pathKey } = require('./java');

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
        const then = sk.search(/\.then\s*\(\s*\)|\bseeThatResponse\s*\(/);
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
        else if (/\bseeThat\s*\(/.test(sk)) {
          // Screenplay: actor.should(seeThat(question, matcher), seeThat(...))
          for (const x of sk.matchAll(/\bseeThat\s*\(/g)) {
            const o = x.index + x[0].length - 1;
            const q = closeParen(sk, o);
            const args = splitTop(code.slice(o + 1, q), sk.slice(o + 1, q)).map((y) => y[0]);
            const n = args.length > 1 ? literal(args[args.length - 1]) : undefined;
            const isCode =
              Number.isInteger(n) && n >= 100 && n < 600 && /status|code/i.test(args.slice(0, -1).join(' '));
            out.push({
              kind: isCode ? 'code' : 'other',
              ...(isCode && { value: n }),
              text: text(code.slice(x.index, q + 1)),
            });
          }
        } else {
          const x =
            /(?:^|[^\w.])((?:\w+\.)*(?:assert\w*|verify\w*|expect\w*|should\w*|[Ee]nsure\w*(?:\.that\w*)?))\s*\(/.exec(
              sk,
            );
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
// Names a person gave: { "GET /orders": ["OrderTest", "OtherTest#method"] }
const keyOf = (text) => {
  const [verb, url] = text.trim().split(/\s+/);
  return `${verb.toUpperCase()} ${pathKey(url || '')}`;
};
const named = (pr, e) =>
  Object.entries(pr.cfg.oldTests || {})
    .filter(([k]) => keyOf(k) === keyOf(`${e.verb} ${e.path}`))
    .flatMap(([, list]) => list);
// Names in config.json that fit no endpoint. A typing mistake there must not pass without a word.
const wrongNames = (pr) => {
  const all = new Set(pr.endpoints.map((e) => keyOf(`${e.verb} ${e.path}`)));
  return Object.keys(pr.cfg.oldTests || {}).filter((k) => !all.has(keyOf(k)));
};
const isNamed = (list, t, m) => list.includes(t.name) || list.includes(`${t.name}#${m.name}`);

// What a test method says itself, collected once: a large project has thousands of tests and hundreds of endpoints.
function facts(pr, t, m) {
  pr._facts ??= new Map();
  if (pr._facts.has(m)) return pr._facts.get(m);
  const j = pr.tests;
  const ms = withHelpers(j, m);
  const calls = Object.create(null);
  for (const h of ms)
    for (const x of h.skel.matchAll(/\.\s*(get|post|put|delete|patch)\s*\(/gi)) {
      const o = x.index + x[0].length - 1;
      const q = closeParen(h.skel, o);
      const a = splitTop(h.body.slice(o + 1, q), h.skel.slice(o + 1, q))[0];
      const text = a ? j.str(a[0], h.type, 0, '{x}') : '';
      if (text.includes('/')) (calls[x[1].toUpperCase()] ??= []).push(text);
    }
  const f = {
    ms,
    calls,
    code: ms.map((h) => h.skel).join('\n'),
    texts: ms.flatMap((h) =>
      strings(h.body).concat(
        [...h.skel.matchAll(/\b([A-Z][\w]*\.)?([A-Z][A-Z\d_]{2,})\b/g)].map((x) => j.str(x[0], t)),
      ),
    ),
  };
  pr._facts.set(m, f);
  return f;
}
// How a test method belongs to an endpoint, or an empty text.
function belongs(pr, e, want, t, m) {
  if (isNamed(want.named, t, m)) return 'named in config.json';
  const f = facts(pr, t, m);
  const own = f.calls[e.verb] || f.texts;
  if (
    own.some((s) => want.re.test(s)) &&
    new RegExp(`\\.\\s*${e.verb}\\s*\\(|\\b${e.verb}\\b`, 'i').test(f.code)
  )
    return 'path in the test';
  // "/" or "/{id}" alone would fit almost every text.
  if (f.calls[e.verb] || !want.word) return '';
  // The path may lie in a helper class or in a library.
  const r = pr.reach.from(m);
  if (r.verbs.size && !r.verbs.has(e.verb)) return '';
  const paths = pr.reach.paths(r);
  r.all ??= paths.join('\n').toLowerCase();
  if (!r.all.includes(want.word) || !paths.some((s) => want.re.test(s))) return '';
  return r.classes.size ? 'path in a library' : 'path in a helper class';
}
// Checks that a helper of another class makes: without this, they would get lost without a word.
function hiddenChecks(pr, ms, asserts) {
  const out = [];
  for (const m of ms)
    for (const s of pr.reach.sourceSteps(m)) {
      if (!s.compiled && !(s.source && s.source !== m.type && s.op === 'call')) continue;
      const call = s.op === 'new' ? `new ${s.simple}` : s.name;
      if ([...asserts, ...out].some((a) => a.text.includes(s.op === 'new' ? s.simple : `${call}(`))) continue;
      const checks = s.compiled
        ? pr.reach.checks(s)
        : assertions(pr.tests, pr.tests.method(s.source.name, s.name)).length > 0;
      if (checks)
        out.push({
          kind: 'other',
          text: `${s.op === 'new' ? call : `${s.simple}.${s.name}`}(...) checks something inside`,
        });
    }
  return out;
}
function describe(pr, t, m, ms, how) {
  const own = assertions(pr.tests, ms);
  const r = pr.reach.from(m);
  const direct = uniq(
    ms.flatMap((h) => pr.reach.sourceSteps(h)).flatMap((s) => (s.compiled ? [s.compiled.name] : [])),
  );
  return {
    key: `${t.name}#${m.name}`,
    file: t.file,
    line: m.line,
    methods: ms,
    how,
    asserts: [...own, ...hiddenChecks(pr, ms, own)],
    // Classes of libraries: those that the test names, and those behind them.
    library: { direct, more: [...r.classes.keys()].filter((n) => !direct.includes(n)), lost: [...r.lost] },
  };
}
const pathOf = (e) =>
  new RegExp(
    `(^|[/}])${e.path
      .replace(/^\//, '')
      .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
      .replace(/\\?\{[^}]*\\?\}/g, '[^/?]+')}/?(\\?.*)?$`,
    'i',
  );
function* testMethods(pr) {
  for (const t of pr.tests.types)
    if (!pr.generated.has(t.file)) for (const m of t.methods.filter(isTest)) yield [t, m];
}
// The tests of an endpoint by name. oldTests adds their assertions and libraries, which takes longer.
function findTests(pr, e, only) {
  const literal = e.path.split('/').filter((x) => x && !/[{*]/.test(x));
  const want = {
    re: pathOf(e),
    named: named(pr, e),
    word: literal.sort((a, b) => b.length - a.length)[0]?.toLowerCase() || '',
  };
  const out = [];
  let all = 0;
  for (const [t, m] of testMethods(pr)) {
    all++;
    if (only && !isNamed(only, t, m)) continue;
    const how = only ? 'named by you' : belongs(pr, e, want, t, m);
    if (how) out.push({ key: `${t.name}#${m.name}`, how, t, m });
  }
  // A path that a large part of the tests reach through helpers is preparation, for example a login.
  const direct = out.filter((o) => !/^path in a (helper|library)/.test(o.how));
  const behind = out.length - direct.length;
  return behind > 10 && behind > all * 0.3 ? direct : out;
}

const oldTests = (pr, e, only) =>
  findTests(pr, e, only).map(({ t, m, how }) => describe(pr, t, m, facts(pr, t, m).ms, how));

const NOISE =
  /^(test|tests|get|post|put|delete|patch|api|rest|controller|v\d+|should|when|then|component|by|the|a|of|and|with|success|valid|case)$/;
const words = (s) =>
  uniq(
    s
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z\d]+/)
      .filter((w) => w && !NOISE.test(w)),
  );
// The endpoint whose path and method name have the words of the test class. Only a hint for a person.
function guess(pr, t) {
  const mine = words(t.name);
  if (!mine.length) return '';
  const list = pr.endpoints
    .map((e) => {
      const its = words(`${e.path.replace(/\{[^}]*\}/g, '')} ${e.method.name}`).join(' ');
      return { key: `${e.verb} ${e.path}`, n: mine.filter((w) => its.includes(w)).length / mine.length };
    })
    .sort((a, b) => b.n - a.n);
  return list.length && list[0].n >= 0.6 && (list.length === 1 || list[0].n > list[1].n) ? list[0].key : '';
}
// Every old test with its endpoints, or with what is missing to find one.
function overview(pr) {
  const matched = new Map();
  for (const e of pr.endpoints)
    for (const o of findTests(pr, e)) {
      if (!matched.has(o.key)) matched.set(o.key, []);
      matched.get(o.key).push({ key: `${e.verb} ${e.path}`, how: o.how });
    }
  return [...testMethods(pr)].map(([t, m]) => {
    const key = `${t.name}#${m.name}`;
    const found = matched.get(key) || [];
    return { key, type: t, found, lost: [...pr.reach.from(m).lost], guess: found.length ? '' : guess(pr, t) };
  });
}
const at = (body, p) =>
  p
    .replace(/\[(\w+)\]/g, '.$1')
    .split('.')
    .filter(Boolean)
    .reduce((v, k) => (v === null || v === undefined ? undefined : k === 'size()' ? v.length : v[k]), body);
const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);

module.exports = {
  isTest,
  withHelpers,
  literal,
  assertions,
  findTests,
  oldTests,
  overview,
  wrongNames,
  guess,
  at,
  same,
};
