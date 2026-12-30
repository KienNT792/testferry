'use strict';
const { read, uniq, walk } = require('./util');
const { splitTop, closeParen } = require('./sql');
const { VERBS, UNKNOWN, annotation, mappings, joinPath, servesPath, strings } = require('./java');

// Finds the HTTP API of a service, and every place that may hide an endpoint which this module cannot read.
// A missed endpoint is worse than a question, so everything unclear ends up in the second list.
const MAPPED = new RegExp(`@(${Object.keys(VERBS).join('|')}|RequestMapping)\\b`);
const keyOf = (e) => `${e.verb} ${e.path}`;

// A class is a controller by its annotation, or by an own annotation that carries @RestController.
const controllerMark = (java, text, depth = 0) =>
  /@(Rest)?Controller\b/.test(text) ||
  (depth < 3 &&
    [...text.matchAll(/@([A-Z]\w*)/g)].some(([, n]) => {
      const t = java.byName.get(n);
      return (
        t &&
        t.kind === 'interface' &&
        t.annotations !== text &&
        controllerMark(java, t.annotations, depth + 1)
      );
    }));
const isAbstract = (t) => /\babstract\b/.test(t.annotations);
const isController = (java, t) => t.kind === 'class' && !isAbstract(t) && controllerMark(java, t.annotations);
const isClient = (t) => annotation(t.annotations, 'FeignClient') !== null;

// All base classes and interfaces of a type that the source contains, nearest first.
function ancestors(java, t, seen = new Set()) {
  return t.supers.flatMap((n) => {
    const s = java.byName.get(n);
    if (!s || seen.has(s)) return [];
    seen.add(s);
    return [s, ...ancestors(java, s, seen)];
  });
}
function endpointsOf(java, t) {
  const up = ancestors(java, t);
  const names = new Set(t.methods.map((m) => m.name));
  const inherited = up
    .filter((s) => s.kind === 'class')
    .flatMap((s) => s.methods.filter((m) => !names.has(m.name)));
  return [...t.methods, ...inherited].flatMap((m) => {
    const own = mappings(java, m, t);
    // Mappings can sit on an interface, for example one that a generator wrote.
    const found = own.length
      ? own
      : up
          .flatMap((s) => s.methods.filter((x) => x.name === m.name && x !== m))
          .flatMap((x) => mappings(java, x, t));
    return found.map((x) => ({ ...x, method: m, signature: x.method, owner: t }));
  });
}
const found = (java) => java.types.filter((t) => isController(java, t)).flatMap((t) => endpointsOf(java, t));
const endpoints = (java) => {
  const l = found(java).filter((e) => !e.path.includes(UNKNOWN));
  return l.filter((e, i) => l.findIndex((x) => keyOf(x) === keyOf(e)) === i);
};

// Operations of an OpenAPI file, in JSON or in the usual form of YAML.
function operations(text) {
  const verb = /^(get|post|put|delete|patch)$/i;
  if (/^\s*\{/.test(text)) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    if (!(data.openapi || data.swagger) || !data.paths) return null;
    return Object.entries(data.paths).flatMap(([p, item]) =>
      Object.entries(item || {})
        .filter(([v]) => verb.test(v))
        .map(([v, o]) => ({ verb: v.toUpperCase(), path: p, id: (o && o.operationId) || '' })),
    );
  }
  if (!/^(openapi|swagger)\s*:/m.test(text)) return null;
  const out = [];
  let inside = false;
  let at = null;
  let depth = null;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) inside = /^paths\s*:/.test(line);
    if (!inside) continue;
    const m = /^(\s+)(["']?)([^\s"'#][^"']*?)\2\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    if (m[3].startsWith('/')) {
      at = m[3];
      depth = null;
    } else if (at && verb.test(m[3]) && (depth === null || depth === m[1].length)) {
      depth = m[1].length;
      out.push({ verb: m[3].toUpperCase(), path: at, id: '' });
    } else if (at && m[3] === 'operationId' && out.length && !out[out.length - 1].id)
      out[out.length - 1].id = m[4].replace(/["']/g, '').trim();
  }
  return out;
}
const samePath = (a, b) => a === b || servesPath(a, b, true) || servesPath(b, a, true);
const matches = (o, e) => o.verb === e.verb && samePath(o.path, e.path);

// OpenAPI files: the ones that a person named, and those inside the service. Files in the service can describe
// another service, so they count only when at least one operation belongs to this one.
function apiFiles(java, named) {
  const own = walk(java.dir, ['.json', '.yml', '.yaml'])
    .filter((f) => !/[\\/]src[\\/]test[\\/]/.test(f) && !named.includes(f))
    .map((f) => ({ file: f, named: false }));
  return [...named.map((f) => ({ file: f, named: true })), ...own]
    .map((x) => ({ ...x, list: operations(read(x.file)) }))
    .filter((x) => x.list && x.list.length);
}

const HARMLESS =
  /^(Serializable|InitializingBean|DisposableBean|ApplicationContextAware|Cloneable|Comparable|EnvironmentAware|ErrorController)$/;

function inventory(java, options = {}) {
  const { extra = [], ignored = {}, openapi = [], rel = (f) => f } = options;
  const open = [];
  const place = (m) => `${rel(m.type ? m.type.file : m.file)}:${m.line}`;
  const ask = (key, why, m) => open.push({ key, why, at: m ? place(m) : '' });
  const list = endpoints(java);
  const problems = [];

  // Endpoints that a person or an agent named, for code that cannot be read.
  for (const x of extra) {
    const [type, name] = String(x.handler || '').split('#');
    const t = java.byName.get(type);
    const m = t && t.methods.find((y) => y.name === name);
    const verb = String(x.method || '').toUpperCase();
    if (!m || !Object.values(VERBS).includes(verb) || !/^\//.test(x.path || ''))
      problems.push(
        `extraEndpoints: ${JSON.stringify(x)} needs a method, a path, and a handler such as "Handler#list"`,
      );
    else if (!list.some((e) => keyOf(e) === `${verb} ${x.path}`))
      list.push({ verb, path: x.path, method: m, signature: m, owner: t, extra: true });
  }
  const contracts = apiFiles(java, openapi);
  const controllers = java.types.filter((t) => isController(java, t));

  // The interface of a contract is often generated during the build. The operation id is the method name.
  for (const { list: ops } of contracts)
    for (const o of ops) {
      if (!o.id || list.some((e) => matches(o, e))) continue;
      const hits = controllers
        .filter((t) => t.supers.some((s) => !java.byName.has(s)))
        .flatMap((t) =>
          t.methods.filter((m) => m.name === o.id && !mappings(java, m).length).map((m) => [t, m]),
        );
      if (hits.length === 1)
        list.push({
          verb: o.verb,
          path: o.path,
          method: hits[0][1],
          signature: hits[0][1],
          owner: hits[0][0],
          contract: true,
        });
    }
  const handled = new Set(list.flatMap((e) => [e.method, e.signature]));
  const covered = (verb, p) => list.some((e) => e.verb === verb && samePath(e.path, p));

  // 0. One path in two places: two applications in one repository, or variants with other parameters.
  for (const e of found(java)) {
    const first = list.find((x) => keyOf(x) === keyOf(e));
    if (first && first.signature !== e.signature)
      ask(
        `${keyOf(e)} ${e.owner.name}#${e.method.name}`,
        `same path as ${first.owner.name}#${first.method.name}. If these are two applications, pair each one on its own`,
        e.method,
      );
  }

  // 1. Mappings whose path is built from something that the source does not show.
  for (const e of found(java))
    if (e.path.includes(UNKNOWN) && !handled.has(e.method))
      ask(
        `${keyOf(e)} ${e.owner.name}#${e.method.name}`,
        'a part of the path is not in the source or the settings',
        e.method,
      );

  // 2. Mapped methods that belong to no controller that testferry knows.
  const clients = new Set(java.types.filter(isClient).flatMap((t) => [t, ...ancestors(java, t)]));
  const reached = new Set(found(java).map((e) => e.signature));
  for (const t of java.types)
    if (!clients.has(t))
      for (const m of t.methods)
        if (MAPPED.test(m.annotations) && !handled.has(m) && !reached.has(m))
          for (const e of mappings(java, m))
            if (!covered(e.verb, e.path)) ask(keyOf(e), `${t.name} is not known as a controller`, m);

  // 3. Controllers with an interface or base class from outside of the source.
  for (const t of controllers) {
    const outside = t.supers.filter((s) => !java.byName.has(s) && !HARMLESS.test(s));
    const silent = t.methods.filter(
      (m) =>
        !handled.has(m) &&
        !reached.has(m) &&
        (/@Override\b/.test(m.annotations) || !list.some((e) => e.owner === t)),
    );
    if (outside.length && (silent.length || !t.methods.length))
      ask(
        `${t.name} ${outside.join(', ')}`,
        `${outside.join(', ')} is not in the source, so mappings on it are invisible${silent.length ? `: ${silent.map((m) => m.name).join(', ')}` : ''}`,
        { file: t.file, line: t.line },
      );
  }

  // 4. Other ways to declare an API.
  for (const t of java.types)
    for (const m of t.methods) {
      if (/\bRouterFunction\b/.test(m.annotations))
        for (const x of m.skel.matchAll(/\b(GET|POST|PUT|DELETE|PATCH)\s*\(/g)) {
          const o = x.index + x[0].length - 1;
          const c = closeParen(m.skel, o);
          const [first] = splitTop(m.body.slice(o + 1, c), m.skel.slice(o + 1, c));
          const p = first ? java.text(java.str(first[0], t, 0, UNKNOWN)) : UNKNOWN;
          if (!covered(x[1], p)) ask(`${x[1]} ${p}`, 'declared in a RouterFunction', m);
        }
      const jax = !clients.has(t) && /@(GET|POST|PUT|DELETE|PATCH)\b(?!\s*\()/.exec(m.annotations);
      if (jax) {
        const at = (text) => strings(annotation(text, 'Path') || '')[0] || '';
        const p = joinPath(at(t.annotations), at(m.annotations));
        if (!covered(jax[1], p)) ask(`${jax[1]} ${p}`, 'declared with JAX-RS', m);
      }
    }

  // 5. Operations of a contract without code.
  for (const { file, named, list: ops } of contracts) {
    if (!named && !ops.some((o) => list.some((e) => matches(o, e)))) continue;
    for (const o of ops)
      if (!list.some((e) => matches(o, e))) ask(keyOf(o), `only in ${rel(file)}, no code found`);
  }
  const all = list.map((e) => ({ ...e, key: keyOf(e), ignored: ignored[keyOf(e)] || '' }));
  const seen = new Set();
  return {
    all,
    problems,
    contracts: contracts.map((c) => c.file),
    // Every place once. A person can close a place with a reason, just like an endpoint.
    open: open.filter((o) => !ignored[o.key] && !seen.has(o.key) && seen.add(o.key)),
    unused: Object.keys(ignored).filter(
      (k) => !all.some((e) => e.key === k) && !open.some((o) => o.key === k),
    ),
    context:
      java.settings.get('server.servlet.context-path') || java.settings.get('spring.webflux.base-path') || '',
  };
}
const outside = (paths, list) =>
  uniq(paths).filter((p) => p.split('/').length > 2 && !list.some((e) => samePath(p, e.path)));

module.exports = { keyOf, isController, endpoints, operations, inventory, outside };
