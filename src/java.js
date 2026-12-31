'use strict';
const { read, lineOf, walk } = require('./util');
const { objName, closeParen, splitTop } = require('./sql');

function blankJava(t) {
  const code = t.split('');
  const skel = t.split('');
  const sp = (arr, a, b) => {
    for (let k = a; k < b && k < arr.length; k++) if (arr[k] !== '\n') arr[k] = ' ';
  };
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '/' && t[i + 1] === '/') {
      let e = t.indexOf('\n', i);
      if (e < 0) e = t.length;
      sp(code, i, e);
      sp(skel, i, e);
      i = e;
    } else if (t[i] === '/' && t[i + 1] === '*') {
      let e = t.indexOf('*/', i + 2);
      e = e < 0 ? t.length : e + 2;
      sp(code, i, e);
      sp(skel, i, e);
      i = e - 1;
    } else if (t.startsWith('"""', i)) {
      let e = t.indexOf('"""', i + 3);
      e = e < 0 ? t.length : e + 3;
      sp(skel, i + 1, e - 1);
      i = e - 1;
    } else if (t[i] === '"' || t[i] === "'") {
      let e = i + 1;
      while (e < t.length && t[e] !== t[i] && t[e] !== '\n') e += t[e] === '\\' ? 2 : 1;
      sp(skel, i + 1, e);
      i = e;
    }
  }
  return { code: code.join(''), skel: skel.join('') };
}
function closeBrace(s, i) {
  let d = 0;
  for (; i < s.length; i++) {
    if (s[i] === '{') d++;
    else if (s[i] === '}' && --d === 0) return i;
  }
  return s.length;
}
const strings = (code) =>
  [...code.matchAll(/"""([\s\S]*?)"""|"((?:[^"\\\n]|\\.)*)"/g)].map((m) =>
    m[1] !== undefined ? m[1] : m[2].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1'),
  );
const baseType = (t) =>
  t
    .replace(/<[\s\S]*$/, '')
    .replace(/[[\]\s.]*$/, '')
    .split('.')
    .pop()
    .trim();
// Arguments of an annotation: null when it is absent, '' when it has none.
function annotation(text, name) {
  const m = new RegExp(`@(?:[\\w.]+\\.)?${name}\\b\\s*(\\()?`).exec(text);
  if (!m) return null;
  if (!m[1]) return '';
  const s = blankJava(text).skel;
  const p = m.index + m[0].length - 1;
  return text.slice(p + 1, closeParen(s, p));
}
function attribute(args, names) {
  const s = blankJava(args).skel;
  for (const [raw, b] of splitTop(
    [...args].map((c, i) => (/[{}]/.test(s[i]) ? ' ' : c)).join(''),
    s.replace(/\{[^}]*\}/g, (x) => x.replace(/[{},]/g, ' ')),
  )) {
    const m = /^(\w+)\s*=/.exec(b);
    if (m ? names.includes(m[1]) : names.includes('value')) return m ? raw.slice(m[0].length) : raw;
  }
  return null;
}

// Start of the annotations and modifiers in front of a type. Braces inside of an annotation do not end it.
function declarationStart(skel, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const c = skel[i];
    if (c === ')') depth++;
    else if (c === '(') depth--;
    else if (depth <= 0 && (c === ';' || c === '{' || c === '}')) return i + 1;
  }
  return 0;
}
function parseJava(file) {
  const text = read(file);
  const { code, skel } = blankJava(text);
  const types = [];
  for (const m of skel.matchAll(
    /\b(class|interface|enum|record)\s+([A-Z]\w*)[^;{}()]*(?:\([^{]*\))?[^;{}]*\{/g,
  )) {
    const open = m.index + m[0].length - 1;
    const close = closeBrace(skel, open);
    let L = '';
    let b = 0;
    let p = 0;
    for (let i = open + 1; i < close; i++) {
      const c = skel[i];
      const top = b === 0 && p === 0;
      let keep = top;
      if (c === '(') {
        keep = top;
        p++;
      } else if (c === ')') {
        p--;
        keep = b === 0 && p === 0;
      } else if (c === '{' && p === 0) {
        keep = b === 0;
        b++;
      } else if (c === '}' && p === 0) {
        b--;
        keep = b === 0;
      }
      L += keep || c === '\n' ? c : ' ';
    }
    const before = declarationStart(skel, m.index);
    const head = m[0].slice(0, -1);
    const t = {
      file,
      kind: m[1],
      name: m[2],
      head,
      annotations: code.slice(before, m.index),
      line: lineOf(text, m.index),
      // Without a prototype: Java code can use names such as toString or constructor.
      fields: Object.create(null),
      constants: Object.create(null),
      methods: [],
      open,
      close,
      level: L,
      code,
      headCode: code.slice(m.index, open),
    };
    t.supers = [...head.replace(/^[^{]*?\b(?=extends|implements)/, '').matchAll(/([A-Z][\w.]*)/g)].map((x) =>
      baseType(x[1]),
    );
    if (!/\b(extends|implements)\b/.test(head)) t.supers = [];
    const base = open + 1;
    for (const f of L.matchAll(/([A-Z][\w.]*(?:<[^;=()]*>)?(?:\[\])?)\s+(\w+)\s*(=|;)/g)) {
      t.fields[f[2]] = baseType(f[1]);
      if (f[3] === '=' && f[1] === 'String') {
        const a = base + f.index + f[0].length;
        let e = skel.indexOf(';', a);
        if (e < 0) e = close;
        t.constants[f[2]] = code.slice(a, e);
      }
    }
    for (const f of L.matchAll(/\b(\w+)\s*\(\s*\)\s*(?:throws\s+[\w.,\s]+)?(\{|;)/g)) {
      const prev = L.slice(0, f.index).trimEnd();
      if (/(\bnew|[=.@])$/.test(prev) || /^(if|for|while|switch|catch|synchronized)$/.test(f[1])) continue;
      const start = Math.max(prev.lastIndexOf(';'), prev.lastIndexOf('}')) + 1;
      if (/=/.test(prev.slice(start))) continue;
      const at = base + f.index;
      const end =
        f[2] === '{' ? closeBrace(skel, base + f.index + f[0].length - 1) : base + f.index + f[0].length;
      const bodyAt = base + f.index + f[0].length;
      const par = skel.indexOf('(', at);
      t.methods.push({
        type: t,
        name: f[1],
        line: lineOf(text, at),
        endLine: lineOf(text, end),
        annotations: code.slice(base + start, at),
        params: code.slice(par + 1, closeParen(skel, par)),
        body: f[2] === '{' ? code.slice(bodyAt, end) : '',
        skel: f[2] === '{' ? skel.slice(bodyAt, end) : '',
        raw: text.slice(at, end + 1),
        abstract: f[2] === ';',
      });
    }
    types.push(t);
  }
  return types;
}

// Names and values of a .properties file, or of a YAML file with nested names. Lists and long texts are left out.
function settings(text, flat) {
  const out = [];
  const stack = [];
  for (const line of text.split('\n')) {
    const m = flat
      ? /^()\s*([^#!\s=:]+)\s*[=:]\s*(.*)$/.exec(line)
      : /^(\s*)([\w.-]+|"[^"]+"|'[^']+')\s*:(?:\s+(.*))?$/.exec(line);
    if (!m) continue;
    while (stack.length && stack[stack.length - 1].indent >= m[1].length) stack.pop();
    const key = [...(stack.length ? [stack[stack.length - 1].key] : []), m[2].replace(/["']/g, '')].join('.');
    const value = (m[3] || '')
      .replace(/\s+#.*$/, '')
      .trim()
      .replace(/^(["'])(.*)\1$/, '$2');
    if (value) out.push([key, value]);
    else if (!flat) stack.push({ indent: m[1].length, key });
  }
  return out;
}

class Java {
  constructor(dir) {
    this.dir = dir;
    this.types = [];
    this.byName = new Map();
    this.subs = new Map();
    this.constants = new Map();
    for (const f of walk(dir, ['.java']))
      for (const t of parseJava(f)) {
        this.types.push(t);
        if (!this.byName.has(t.name)) this.byName.set(t.name, t);
        for (const s of t.supers) {
          if (!this.subs.has(s)) this.subs.set(s, []);
          this.subs.get(s).push(t);
        }
        for (const [k, v] of Object.entries(t.constants)) {
          this.constants.set(`${t.name}.${k}`, v);
          if (!this.constants.has(k)) this.constants.set(k, v);
        }
      }
    this.mappers = new Map();
    for (const f of walk(dir, ['.xml'])) {
      const x = read(f);
      const ns = /<mapper\s+[^>]*namespace\s*=\s*"([^"]+)"/.exec(x);
      if (!ns) continue;
      for (const m of x.matchAll(
        /<(select|insert|update|delete)\s+[^>]*\bid\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g,
      ))
        this.mappers.set(
          `${ns[1].split('.').pop()}#${m[2]}`,
          m[3].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' '),
        );
    }
  }
  // Value of a string expression made of literals and constants.
  str(expr, type, depth = 0, unknown = '') {
    if (expr === null || expr === undefined || depth > 5) return '';
    return [...expr.matchAll(/"""([\s\S]*?)"""|"((?:[^"\\\n]|\\.)*)"|([A-Za-z_][\w.]*)/g)]
      .map((m) => {
        if (m[3] === undefined) return m[1] !== undefined ? m[1] : m[2];
        const k = m[3].split('.');
        const own = k.length === 1 && type && type.constants[k[0]];
        const v =
          own ||
          this.constants.get(k.slice(-2).join('.')) ||
          (k.length === 1 ? this.constants.get(k[0]) : undefined);
        return v ? this.str(v, type, depth + 1, unknown) : unknown;
      })
      .join('');
  }
  // Settings of the application, for paths such as "${api.path}/orders". The main file wins over profiles.
  get settings() {
    if (this._settings) return this._settings;
    const files = walk(this.dir, ['.yml', '.yaml', '.properties'])
      .filter((f) => /[\\/](application|bootstrap)[\w.-]*$/.test(f) && !/[\\/]src[\\/]test[\\/]/.test(f))
      .sort((a, b) => a.length - b.length);
    this._settings = new Map();
    for (const f of files)
      for (const [k, v] of settings(read(f), /\.properties$/.test(f)))
        if (!this._settings.has(k)) this._settings.set(k, v);
    return this._settings;
  }
  // Replaces "${name}" and "${name:default}". Unknown names stay visible as an unknown part of the path.
  text(value, depth = 0) {
    return value.replace(/\$\{([\w.-]+)(?::([^}]*))?\}/g, (all, k, fallback) => {
      const v = this.settings.has(k) ? this.settings.get(k) : fallback;
      return v === undefined || depth > 4 ? UNKNOWN : this.text(v, depth + 1);
    });
  }
  // seen stops at a class that extends another class with the same name from a different package.
  method(typeName, name, seen = new Set()) {
    const t = this.byName.get(typeName);
    if (!t || seen.has(t)) return [];
    seen.add(t);
    const own = t.methods.filter((m) => m.name === name && !m.abstract);
    if (own.length) return own;
    const impl = (this.subs.get(typeName) || []).flatMap((s) =>
      s.methods.filter((m) => m.name === name && !m.abstract),
    );
    if (impl.length) return impl;
    const decl = t.methods.filter((m) => m.name === name);
    if (decl.length) return decl;
    for (const s of t.supers) {
      const r = this.method(s, name, seen);
      if (r.length) return r;
    }
    return [];
  }
  entity(name) {
    this._ent ??= new Map(
      this.types
        .filter((t) => annotation(t.annotations, 'Entity') !== null)
        .reverse()
        .map((t) => [t.name, t]),
    );
    return this._ent.get(name);
  }
  entityTable(name) {
    const t = this.entity(name);
    if (!t) return null;
    const a = annotation(t.annotations, 'Table');
    const n = a && this.str(attribute(a, ['name']), t);
    return objName(n || name.replace(/([a-z\d])([A-Z])/g, '$1_$2'));
  }
}
const VERBS = {
  GetMapping: 'GET',
  PostMapping: 'POST',
  PutMapping: 'PUT',
  DeleteMapping: 'DELETE',
  PatchMapping: 'PATCH',
};
const joinPath = (...p) => `/${p.join('/').split('/').filter(Boolean).join('/')}`;
const pathKey = (p) =>
  p
    .replace(/\?.*$/, '')
    .replace(/\{[^}]*\}/g, '{}')
    .replace(/\/+$/, '')
    .toLowerCase();
// True when a concrete path such as /prices/ABC belongs to the declared path /prices/{symbol}. The concrete path
// may have a prefix that the code does not show, for example a context path. With "literal", at least one
// segment must be equal and not only match a variable.
function servesPath(concrete, declared, literal) {
  const parts = (p) => p.split('?')[0].split('/').filter(Boolean);
  const have = parts(concrete);
  const want = parts(declared);
  const from = have.length - want.length;
  if (from < 0) return false;
  const equal = (w, i) => w === have[from + i];
  const open = (w, i) => /[{*]/.test(w) || /[{*]/.test(have[from + i]);
  return want.every((w, i) => equal(w, i) || open(w, i)) && (!literal || want.some(equal));
}
// The parts of an annotation value: one string expression, or several in braces.
function values(java, args, type, unknown) {
  const raw = attribute(args || '', ['value', 'path']);
  if (raw === null) return [''];
  const list = splitTop(raw, blankJava(raw).skel).map(([x]) => java.text(java.str(x, type, 0, unknown)));
  return list.length ? list : [''];
}
// Marks the part of a path that cannot be read from the code.
const UNKNOWN = '{?}';
// Every method and path of a mapped method. owner is the controller. It differs from the type of the method when
// the mapping sits on an interface or on a base class.
function mappings(java, m, owner = m.type) {
  const out = [];
  for (const [a, verb] of [...Object.entries(VERBS), ['RequestMapping', null]]) {
    const args = annotation(m.annotations, a);
    if (args === null) continue;
    const at = [owner, m.type].find((t) => annotation(t.annotations, 'RequestMapping') !== null) || owner;
    const root = annotation(at.annotations, 'RequestMapping');
    const method = attribute(args, ['method']) || '';
    const found = [...method.matchAll(/\b(?:RequestMethod\s*\.\s*)?(GET|POST|PUT|DELETE|PATCH)\b/g)].map(
      (x) => x[1],
    );
    for (const v of verb ? [verb] : found.length ? found : ['GET'])
      for (const r of values(java, root, at, UNKNOWN))
        for (const p of values(java, args, m.type, UNKNOWN))
          out.push({ verb: v, path: joinPath(r, p), method: m, anyVerb: !verb && !found.length });
  }
  return out;
}

module.exports = {
  settings,
  blankJava,
  closeBrace,
  strings,
  baseType,
  annotation,
  attribute,
  parseJava,
  Java,
  VERBS,
  joinPath,
  pathKey,
  servesPath,
  UNKNOWN,
  mappings,
};
