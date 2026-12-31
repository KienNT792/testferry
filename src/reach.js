'use strict';
const { uniq } = require('./util');
const { FRAMEWORK } = require('./library');

// Follows a test method through helper classes, in the test repository and in libraries, and collects the paths and
// HTTP methods that it may call. Screens of the Screenplay pattern are followed as well: a test only creates a
// question or a task, and Serenity calls its methods later.

const LATER = /^(<init>|answeredBy|performAs|matches|matchesSafely|apply|accept|call|execute|run|get|build)$/;
const VERB = /^(get|post|put|delete|patch)$/i;
const HTTP = /restassured|\.rest\.|http|feign|retrofit/i;
const CHECK = /(^|\.)(junit|testng|assertj|hamcrest|truth)\.|ValidatableResponse|Assert/;
const MAX = 400;
const JAVA =
  /^(String|Object|Integer|Long|Double|Float|Boolean|Short|Byte|Character|Math|System|Thread|Class|Number|Iterable|Runnable|StringBuilder|StringBuffer|\w*(Exception|Error)|Override|Deprecated|SuppressWarnings)$/;

const packageOf = (code) => (/^\s*package\s+([\w.]+)/m.exec(code) || ['', ''])[1];
function importsOf(type) {
  type.imports ??= {
    names: new Map(
      [...type.code.matchAll(/^\s*import\s+(?:static\s+)?([\w.]*?)\.?([A-Z]\w*)(?:\.[\w*]+)?\s*;/gm)].map(
        (m) => [m[2], `${m[1]}.${m[2]}`],
      ),
    ),
    all: [...type.code.matchAll(/^\s*import\s+([a-z][\w.]*)\.\*\s*;/gm)]
      .map((m) => m[1])
      .concat(packageOf(type.code)),
  };
  return type.imports;
}

class Reach {
  constructor(java, library) {
    this.java = java;
    this.library = library;
    this.memo = new Map();
    this.sources = new Map();
    this.packages = new Set(java.types.map((t) => packageOf(t.code)));
  }
  // The class behind a simple name in a source file.
  find(name, type) {
    const own = this.java.byName.get(name);
    if (own) return { source: own };
    const { names, all } = importsOf(type);
    const full = names.has(name) ? [names.get(name)] : all.filter(Boolean).map((p) => `${p}.${name}`);
    for (const f of full) {
      const c = this.library.get(f);
      if (c) return { compiled: c };
    }
    if (names.has(name) && !FRAMEWORK.test(names.get(name))) return { lost: names.get(name) };
    // "import a.b.*": the class may come from there. Say it, unless it is a usual one of Java.
    const open =
      names.has(name) || JAVA.test(name)
        ? ''
        : all.find((p) => p && !FRAMEWORK.test(`${p}.`) && !this.packages.has(p));
    if (open) return { lost: `${open}.*` };
    return names.has(name) ? { framework: names.get(name) } : null;
  }
  // What a source method uses, in the same form as the steps of a compiled one.
  sourceSteps(m) {
    if (!this.sources.has(m)) this.sources.set(m, this.readSteps(m));
    return this.sources.get(m);
  }
  readSteps(m) {
    const t = m.type;
    const out = [];
    const typeOf = (v) => {
      for (let c = t, i = 0; c && i < 5; c = this.java.byName.get(c.supers[0]), i++)
        if (c.fields[v]) return c.fields[v];
      const local = new RegExp(`\\b([A-Z]\\w*)(?:<[^;=()]*>)?\\s+${v}\\b`).exec(`${m.params};${m.skel}`);
      return local ? local[1] : null;
    };
    const constant = (key, owner) => {
      const v = owner && owner.constants[key];
      if (v) out.push({ op: 'text', value: this.java.str(v, owner, 0, '{x}') });
      return Boolean(v);
    };
    const re =
      /"[^"\n]*"|\bnew\s+([A-Z]\w*)|\b([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*(\()?|(?<![\w.])([a-z]\w*)\s*(\()|(?<![\w.])([A-Za-z_]\w*)\b/g;
    for (let x = re.exec(m.skel); x; x = re.exec(m.skel)) {
      if (x[0][0] === '"')
        out.push({ op: 'text', value: m.body.slice(x.index + 1, x.index + x[0].length - 1) });
      else if (x[1]) {
        const c = this.find(x[1], t);
        if (c) out.push({ op: 'new', ...c, simple: x[1] });
      } else if (x[2]) {
        const [, , left, right, call] = x;
        const isType = /^[A-Z]/.test(left);
        const name = isType ? left : left === 'this' ? null : typeOf(left);
        // A chain such as a.b().c(): the next search starts at the second name.
        if (!call) re.lastIndex = x.index + x[0].length - right.length;
        const c = name && this.find(name, t);
        if (left === 'this') {
          re.lastIndex = x.index + x[0].length - right.length - (call ? 1 : 0);
          if (!call) constant(right, t);
        } else if (right === 'class' && c) out.push({ op: 'new', ...c, simple: left });
        else if (call) {
          re.lastIndex = x.index + x[0].length;
          if (c) out.push({ op: 'call', ...c, simple: name, name: right });
          else if (VERB.test(right)) out.push({ op: 'verb', value: right.toUpperCase() });
          if (c && c.framework && (VERB.test(name) || VERB.test(right)) && HTTP.test(c.framework))
            out.push({ op: 'verb', value: (VERB.test(name) ? name : right).toUpperCase() });
        } else if (c && c.source)
          constant(right, c.source) ||
            enumTexts(c.source, right).forEach((v) => out.push({ op: 'text', value: v }));
        else if (c && c.compiled) out.push({ op: 'get', ...c, name: right });
      } else if (x[5]) {
        if (VERB.test(x[5])) out.push({ op: 'verb', value: x[5].toUpperCase() });
        for (const h of this.java.method(t.name, x[5]))
          out.push({ op: 'call', source: h.type, simple: h.type.name, name: x[5] });
      } else if (x[7]) constant(x[7], t);
    }
    // Methods that are chained to a call: given().get("/orders").
    for (const v of m.skel.matchAll(/\)\s*\.\s*(get|post|put|delete|patch)\s*\(/gi))
      out.push({ op: 'verb', value: v[1].toUpperCase() });
    return out;
  }
  // Everything behind one test method.
  from(start) {
    if (!this.memo.has(start)) this.memo.set(start, this.follow([{ m: start }]));
    return this.memo.get(start);
  }
  // Does a method of another class check something? "name" is null for an object that a framework calls later.
  checks(step) {
    if (step.compiled)
      return this.follow(this.compiledMethods(step.compiled, step.op === 'new' ? null : step.name)).checks;
    return false;
  }
  follow(first) {
    const r = { texts: [], verbs: new Set(), classes: new Map(), lost: new Set(), checks: false };
    const seen = new Set();
    // Objects that exist: a call of a parent's method may end in one of them.
    const made = new Set();
    const queue = [...first];
    for (const f of first) if (f.c) made.add(f.c);
    const later = (c) => {
      if (c.source)
        for (const m of c.source.methods)
          if (LATER.test(m.name) || m.name === c.source.name) queue.push({ m });
      if (c.compiled) {
        made.add(c.compiled);
        this.compiledMethods(c.compiled, null).forEach((x) => queue.push(x));
      }
    };
    while (queue.length && seen.size < MAX) {
      const { m, c } = queue.shift();
      if (seen.has(m)) continue;
      seen.add(m);
      const steps = c ? m.steps : this.sourceSteps(m);
      const texts = [];
      for (const s of steps) {
        if (s.op === 'text') texts.push(s.value);
        else if (s.op === 'verb') r.verbs.add(s.value);
        else if (c) this.compiledStep(s, texts, r, queue, made);
        else {
          if (s.lost) r.lost.add(s.lost);
          if (s.compiled) r.classes.set(s.compiled.name, s.compiled);
          if (s.op === 'new') later(s);
          else if (s.op === 'get') texts.push(...this.field(s.compiled, s.name));
          else if (s.op === 'call') {
            if (s.source) this.java.method(s.source.name, s.name).forEach((x) => queue.push({ m: x }));
            if (s.compiled) this.compiledMethods(s.compiled, s.name).forEach((x) => queue.push(x));
          }
        }
      }
      r.texts.push(texts);
    }
    return r;
  }
  compiledStep(s, texts, r, queue, made) {
    const inside = s.cls && !FRAMEWORK.test(s.cls);
    const last = s.cls ? s.cls.split('.').pop() : '';
    if (s.op === 'get') {
      if (inside) texts.push(...this.field(this.library.get(s.cls), s.name));
      if (VERB.test(s.name)) r.verbs.add(s.name.toUpperCase());
    } else if (s.op === 'call' && !inside) {
      if (HTTP.test(s.cls)) for (const n of [last, s.name]) if (VERB.test(n)) r.verbs.add(n.toUpperCase());
      if (CHECK.test(s.cls)) r.checks = true;
    } else if ((s.op === 'new' || s.op === 'class' || s.op === 'call') && inside) {
      const c = this.library.get(s.cls);
      if (!c) return;
      if (!s.cls.includes('$')) r.classes.set(c.name, c);
      if (s.op !== 'call') made.add(c);
      this.compiledMethods(c, s.op === 'call' ? s.name : null).forEach((x) => queue.push(x));
      if (s.op === 'call')
        for (const o of made)
          if (o !== c && this.extends(o, c.name))
            this.compiledMethods(o, s.name).forEach((x) => queue.push(x));
    }
  }
  extends(c, name) {
    for (let k = c, i = 0; k && i < 6; k = this.library.get(k.parent), i++)
      if (k.name === name || k.interfaces.includes(name)) return true;
    return false;
  }
  // Methods by name, also from a parent. Without a name: those that a framework calls later.
  compiledMethods(c, name) {
    const out = [];
    for (let k = c, i = 0; k && i < 6; k = this.library.get(k.parent), i++) {
      const own = k.methods.filter((m) => (name ? m.name === name : LATER.test(m.name)));
      out.push(...own.map((m) => ({ m, c: k })));
      if (name && own.length) break;
    }
    return out;
  }
  // Texts of a field. It may refer to other fields.
  field(c, name, depth = 0) {
    for (let k = c, i = 0; k && i < 6; k = this.library.get(k.parent), i++)
      if (k.fields.has(name))
        return depth > 4
          ? []
          : k.fields
              .get(name)
              .flatMap((t) =>
                t.op === 'text'
                  ? [t.value]
                  : t.cls === k.name && t.name === name
                    ? []
                    : this.field(this.library.get(t.cls), t.name, depth + 1),
              );
    return [];
  }
  // All paths that may come out: single texts, neighbours joined, and settings behind a name such as "api.sync.path".
  paths(r) {
    if (r.paths) return r.paths;
    const { settings } = this.library;
    const out = [];
    for (const list of r.texts) {
      const l = list.flatMap((t) =>
        /^[\w-]+(\.[\w-]+)+$/.test(t) && settings.has(t) ? [settings.get(t)] : [t],
      );
      for (let i = 0; i < l.length; i++)
        for (let n = 1; n <= 4 && i + n <= l.length; n++) {
          const part = l.slice(i, i + n);
          out.push(part.join(''));
          if (n > 1) out.push(part.join('{x}'));
        }
    }
    return (r.paths = uniq(
      out.filter((s) => s.includes('/')).map((s) => s.replace(/^https?:\/\/[^/]+/, '')),
    ));
  }
}
// Texts in the brackets of an enum constant: SYNC("/sync")
function enumTexts(type, name) {
  if (type.kind !== 'enum') return [];
  const m = new RegExp(`[{,]\\s*${name}\\s*\\(([^;]*?)\\)\\s*[,;{}]`).exec(
    type.code.slice(type.open, type.close + 1),
  );
  return m ? [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]) : [];
}

module.exports = { Reach, HTTP };
