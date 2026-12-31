'use strict';
const { PLACEHOLDER, uniq, lineOf } = require('./util');
const { closeParen, splitTop } = require('./sql');
const { blankJava, annotation, attribute, baseType } = require('./java');

// Removes annotations from a piece of Java code and returns both parts.
function peel(code) {
  let rest = '';
  const found = [];
  const s = blankJava(code).skel;
  for (let i = 0; i < code.length;) {
    const m = s[i] === '@' && /^@(?!interface)[\w.]+/.exec(s.slice(i));
    if (!m) {
      rest += code[i++];
      continue;
    }
    let e = i + m[0].length;
    const p = /^\s*\(/.exec(s.slice(e));
    if (p) e = closeParen(s, e + p[0].length - 1) + 1;
    found.push(code.slice(i, e).replace(/\s+/g, ' '));
    i = e;
  }
  return {
    rest: rest
      .replace(
        /\b(public|protected|private|static|final|abstract|default|synchronized|transient|volatile)\b/g,
        ' ',
      )
      .replace(/\s+/g, ' ')
      .trim(),
    found,
  };
}
const returnType = (m) => peel(m.annotations).rest.replace(/^<[^>]*(?:<[^>]*>[^>]*)*>\s*(?=[A-Z\w])/, '');
const parameters = (m) =>
  splitTop(
    m.params,
    blankJava(m.params).skel.replace(/<[^<>]*(?:<[^<>]*>[^<>]*)*>/g, (x) => x.replace(/,/g, ' ')),
  )
    .map(([raw]) => {
      const p = peel(raw);
      const x = /^(.*\S)\s+(\w+)$/.exec(p.rest);
      return x ? { type: x[1], name: x[2], annotations: p.found } : null;
    })
    .filter(Boolean);

// Fields of a class with full types and annotations, inherited fields first.
function members(java, t, depth = 0) {
  if (t.kind === 'record') {
    const s = blankJava(t.headCode).skel;
    const o = s.indexOf('(');
    return parameters({ params: t.headCode.slice(o + 1, closeParen(s, o)) });
  }
  const out = [];
  const up = t.kind === 'class' && /\bextends\b/.test(t.head) && java.byName.get(t.supers[0]);
  if (up && up !== t && depth < 4) out.push(...members(java, up, depth + 1));
  let from = 0;
  for (let i = 0; i < t.level.length; i++) {
    const c = t.level[i];
    if (c === '}') {
      from = i + 1;
      continue;
    }
    if (c !== ';') continue;
    const raw = t.code.slice(t.open + 1 + from, t.open + 1 + i);
    from = i + 1;
    if (/\bstatic\b/.test(raw)) continue;
    const p = peel(raw);
    const m = /^([\w.]+(?:<.*>)?(?:\[\])?)\s+(\w+)\s*(?:=[\s\S]*)?$/.exec(p.rest);
    if (m && !/^(return|package|import)$/.test(m[1]))
      out.push({ type: m[1], name: m[2], annotations: p.found });
  }
  return out;
}
const typeArgs = (s) => {
  const m = /<([\s\S]*)>$/.exec(s);
  if (!m) return [];
  const b = m[1];
  const r = [];
  let d = 0;
  let a = 0;
  for (let i = 0; i <= b.length; i++) {
    if (b[i] === '<') d++;
    else if (b[i] === '>') d--;
    else if (i === b.length || (b[i] === ',' && d === 0)) {
      r.push(b.slice(a, i).trim());
      a = i + 1;
    }
  }
  return r;
};
const jsonName = (java, t, f) => {
  const a = f.annotations.find((x) => /@(JsonProperty|SerializedName)\b/.test(x));
  return (
    (a &&
      java.str(
        attribute(annotation(a, /JsonProperty/.test(a) ? 'JsonProperty' : 'SerializedName'), ['value']),
        t,
      )) ||
    f.name
  );
};
// JSON skeleton of a type. Every value is "?".
function shape(java, type, env = {}, seen = [], notes = new Map()) {
  type = type.replace(/^\?\s*(extends|super)\s+/, '').trim();
  if (env[type]) return shape(java, env[type], {}, seen, notes);
  if (/\[\]$/.test(type)) return [shape(java, type.slice(0, -2), env, seen, notes)];
  const base = baseType(type);
  const args = typeArgs(type).map((a) => env[a] || a);
  if (/^(ResponseEntity|Mono|Optional|CompletableFuture|Callable|DeferredResult|HttpEntity)$/.test(base))
    return args.length ? shape(java, args[0], env, seen, notes) : PLACEHOLDER;
  if (/^(List|Set|Collection|Flux|Iterable|ArrayList)$/.test(base))
    return [args.length ? shape(java, args[0], env, seen, notes) : PLACEHOLDER];
  if (/^(void|Void)$/.test(base)) return null;
  const t = java.byName.get(base);
  if (!t || t.kind === 'interface' || seen.includes(base) || seen.length > 5) return PLACEHOLDER;
  if (t.kind === 'enum') {
    notes.set(base, `one of ${(t.level.split(';')[0].match(/\b[A-Z][A-Z\d_]*\b/g) || []).join(', ')}`);
    return PLACEHOLDER;
  }
  const names = (/^[^{(]*?\w+\s*<([^>{(]*)>/.exec(t.head.replace(/\b(extends|implements)[\s\S]*$/, '')) || [
    '',
    '',
  ])[1]
    .split(',')
    .map((x) => x.trim().split(/\s+/)[0]);
  const inner = Object.fromEntries(names.map((n, i) => [n, args[i]]).filter((x) => x[0] && x[1]));
  const fs = members(java, t).filter((f) => !f.annotations.some((a) => /@JsonIgnore\b(?!P)/.test(a)));
  if (!fs.length) return PLACEHOLDER;
  notes.set(
    base,
    fs
      .map((f) =>
        [
          jsonName(java, t, f),
          f.type,
          ...f.annotations.filter((a) =>
            /@(NotNull|NotBlank|NotEmpty|Size|Min|Max|Pattern|Positive|PositiveOrZero|Digits|Email|DecimalMin|DecimalMax|JsonFormat|Past|Future)\b/.test(
              a,
            ),
          ),
        ].join(' '),
      )
      .join(', '),
  );
  return Object.fromEntries(
    fs.map((f) => [jsonName(java, t, f), shape(java, f.type, inner, seen.concat(base), notes)]),
  );
}

// HTTP status of each exception that a handler or @ResponseStatus maps.
function statuses(java) {
  const map = new Map();
  const code = (x) => (/HttpStatus\.(\w+)/.exec(x || '') || [])[1];
  for (const t of java.types) {
    const own = annotation(t.annotations, 'ResponseStatus');
    if (own) map.set(t.name, code(own) || own);
    for (const m of t.methods) {
      const h = annotation(m.annotations, 'ExceptionHandler');
      if (h === null) continue;
      const s = code(annotation(m.annotations, 'ResponseStatus')) || code(m.body) || 'see handler';
      const l = [...`${h} `.matchAll(/(\w+)\.class/g)].map((x) => x[1]);
      for (const x of l.length
        ? l
        : parameters(m)
            .map((p) => baseType(p.type))
            .filter((p) => /Exception|Error/.test(p)))
        map.set(x, `${s} (${t.name}#${m.name})`);
    }
  }
  return (name) => {
    for (let t = name, i = 0; t && i < 6; i++) {
      if (map.has(t)) return map.get(t);
      const c = java.byName.get(t);
      t = c && c.supers[0];
    }
    return map.get('RuntimeException') || map.get('Exception') || 'unknown';
  };
}
// Every place in the code path that ends in an error: a candidate for a test case.
function errors(java, methods) {
  const status = statuses(java);
  const out = [];
  for (const m of methods)
    for (const x of m.skel.matchAll(
      /\bthrow\s+new\s+(\w+)|\.orElseThrow\s*\(\s*(?:\(\s*\)\s*->\s*(?:new\s+)?(\w+)|(\w+)::new)?/g,
    )) {
      const name = x[1] || x[2] || x[3] || 'NoSuchElementException';
      let when = x[1] ? '' : 'value not found';
      if (x[1]) {
        const l = [...m.skel.slice(0, x.index).matchAll(/\b(if|catch)\s*\(/g)].pop();
        if (l) {
          const o = l.index + l[0].length - 1;
          const c = closeParen(m.skel, o);
          if (c < x.index && !m.skel.slice(c, x.index).includes('}'))
            when = `${l[1]} (${m.body
              .slice(o + 1, c)
              .replace(/\s+/g, ' ')
              .trim()})`;
        }
      }
      out.push({ at: `${m.type.name}#${m.name}`, name, when, status: status(name) });
    }
  return out.filter(
    (e, i) => out.findIndex((f) => f.at === e.at && f.name === e.name && f.when === e.when) === i,
  );
}
const unfinished = (methods) =>
  uniq(
    methods
      .map((m) => [m, /\b(TODO|FIXME)\b|UnsupportedOperationException|NotImplemented/.exec(m.raw)])
      .filter(([, found]) => found)
      .map(
        ([m, found]) =>
          `${m.type.name}#${m.name} (${found[0]}, line ${m.line + lineOf(m.raw, found.index) - 1})`,
      ),
  );
const listeners = (java) =>
  java.types.flatMap((t) =>
    t.methods
      .filter((m) => /@(Kafka|Rabbit|Jms|Stream)Listener\b/.test(m.annotations))
      .map((m) => `${t.name}#${m.name}`),
  );
module.exports = { jsonName, peel, returnType, parameters, members, shape, errors, unfinished, listeners };
