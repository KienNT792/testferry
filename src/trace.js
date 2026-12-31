'use strict';
const { PLACEHOLDER, read } = require('./util');
const { splitTop, closeParen, sqlTables, blankSql } = require('./sql');
const { blankJava, strings, annotation, attribute, joinPath, mappings } = require('./java');

function trace(java, start) {
  const seen = new Set();
  const flow = [];
  const methods = [];
  const mode = Object.create(null);
  const use = (n, m) => (mode[n] ||= new Set()).add(m);
  const dep = {
    tables: new Set(),
    related: new Set(),
    routines: new Set(),
    calls: new Set(),
    downstream: [],
    cache: new Set(),
    messaging: new Set(),
    sql: [],
  };
  const entity = (name, m = 'read') => {
    const tab = java.entityTable(name);
    if (!tab) return;
    dep.tables.add(tab);
    use(tab, m);
    for (const f of Object.values(java.entity(name).fields)) {
      const r = java.entityTable(f);
      if (r) dep.related.add(r);
    }
    for (const m of read(java.entity(name).file).matchAll(/(?:List|Set|Collection)<\s*(\w+)\s*>/g)) {
      const r = java.entityTable(m[1]);
      if (r) dep.related.add(r);
    }
  };
  const sql = (text) => {
    if (!/\b(select|insert|update|delete|merge|call|begin|from)\b/i.test(text)) return;
    for (const m of text.matchAll(/(?:\{\s*(?:\?\s*=\s*)?call|\bbegin|\bcall)\s+([A-Za-z][\w$#.]*)\s*[(}]/gi))
      dep.routines.add(m[1].toUpperCase());
    for (const m of blankSql(text).matchAll(/(?<![.\w$])((?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*)\s*\(/g))
      if (!/\b(INTO|TABLE)\s+$/i.test(text.slice(0, m.index))) {
        const name = m[1].toUpperCase();
        dep.calls.add(name);
        if (java.isRoutine && java.isRoutine(name)) dep.routines.add(name);
      }
    if (/\b(select|insert|update|delete|merge|from)\b/i.test(text))
      for (const n of sqlTables(text)) {
        const e = [...java.byName.keys()].find((k) => k.toUpperCase() === n && java.entityTable(k));
        const w =
          new RegExp(`\\bINSERT\\s+INTO\\s+(?:\\w+\\.)?${n.replace(/\$/g, '\\$')}\\b`, 'i').test(text) &&
          !new RegExp(`\\b(FROM|JOIN|UPDATE)\\s+(?:\\w+\\.)?${n.replace(/\$/g, '\\$')}\\b`, 'i').test(text)
            ? 'write'
            : 'read';
        if (e) entity(e, w);
        else {
          dep.tables.add(n);
          use(n, w);
        }
      }
  };
  const visit = (m, depth) => {
    const key = `${m.type.file}:${m.line}`;
    if (seen.has(key) || depth > 25) return;
    seen.add(key);
    const t = m.type;
    const text = `${m.annotations}\n${m.body}`;
    flow.push({ name: `${t.name}#${m.name}`, file: t.file, line: m.line, end: m.endLine });
    methods.push(m);
    const feign = annotation(t.annotations, 'FeignClient');
    if (feign !== null) {
      const x = mappings(java, m)[0];
      const p = annotation(t.annotations, 'FeignClient');
      dep.downstream.push({
        client: `${t.name}#${m.name}`,
        method: x ? x.verb : PLACEHOLDER,
        path: x ? joinPath(java.str(attribute(p, ['path']), t), x.path) : PLACEHOLDER,
        m,
      });
      return;
    }
    const repo = /Repository\s*<\s*(\w+)/.exec(t.head);
    if (repo && annotation(m.annotations, 'Procedure') === null) entity(repo[1]);
    if (java.mappers.has(`${t.name}#${m.name}`)) sql(java.mappers.get(`${t.name}#${m.name}`));
    const literals = strings(text);
    const names = [...m.skel.matchAll(/\b([A-Z][A-Z\d_]{2,})\b/g)]
      .map((x) => t.constants[x[1]] || java.constants.get(x[1]))
      .filter(Boolean)
      .map((e) => java.str(e, t));
    sql(literals.join(' '));
    for (const n of names) sql(n);
    for (const [re, cat] of [
      [/\bwith(?:Procedure|Function)Name\s*\(([^)]*)\)/g, true],
      [/\bcreateStoredProcedureQuery\s*\(([^,)]*)/g, false],
    ])
      for (const x of m.body.matchAll(re)) {
        const c = cat && /\bwithCatalogName\s*\(([^)]*)\)/.exec(m.body);
        const n = java.str(x[1], t).toUpperCase();
        if (n) dep.routines.add(c ? `${java.str(c[1], t).toUpperCase()}.${n}` : n);
      }
    const proc = annotation(m.annotations, 'Procedure');
    if (proc !== null) {
      const n = java.str(attribute(proc, ['procedureName', 'value', 'name']), t) || m.name;
      dep.routines.add(n.toUpperCase());
    }
    for (const x of m.body.matchAll(
      /\.(exchange|getForObject|getForEntity|postForObject|postForEntity|uri)\s*\(([^;]*)/g,
    ))
      if (
        /restTemplate|webClient|restClient|\.uri/i.test(m.body.slice(Math.max(0, x.index - 40), x.index + 5))
      ) {
        const u = java.str(
          splitTop(x[2], blankJava(x[2]).skel)[0]
            ? splitTop(x[2], blankJava(x[2]).skel)[0][0].replace(/\)+$/, '')
            : '',
          t,
        );
        const verb = /HttpMethod\.(\w+)/.exec(x[2]);
        dep.downstream.push({
          client: `${t.name}#${m.name}`,
          method: verb ? verb[1] : /^post/.test(x[1]) ? 'POST' : /^get/.test(x[1]) ? 'GET' : PLACEHOLDER,
          path: u || PLACEHOLDER,
        });
      }
    for (const a of ['Cacheable', 'CacheEvict', 'CachePut']) {
      const x = annotation(m.annotations, a);
      if (x !== null) dep.cache.add(`@${a}(${x.replace(/\s+/g, ' ').trim()})`);
    }
    if (/\b\w*[rR]edis\w*\s*\.|\bopsFor(Value|Hash|List|Set)\b/.test(m.skel))
      dep.cache.add(`Redis in ${t.name}#${m.name}`);
    for (const x of m.skel.matchAll(
      /\b(\w*(?:kafka|rabbit|amqp|jms)\w*|streamBridge)\s*\.\s*(send\w*|convertAndSend|convertSendAndReceive)\s*\(/gi,
    )) {
      const o = x.index + x[0].length - 1;
      const c = closeParen(m.skel, o);
      const args = splitTop(m.body.slice(o + 1, c), m.skel.slice(o + 1, c)).map((y) => y[0]);
      const kind = /kafka/i.test(x[1])
        ? 'Kafka topic'
        : /rabbit|amqp/i.test(x[1])
          ? 'RabbitMQ'
          : /jms/i.test(x[1])
            ? 'JMS'
            : 'binding';
      const val = (a) => {
        const v = java.str(a, t);
        if (v) return v;
        const f = new RegExp(
          `@Value\\s*\\(\\s*"([^"]+)"\\s*\\)[^;]*\\b${(/(\w+)\s*$/.exec(a) || ['', '-'])[1]}\\s*;`,
        ).exec(t.code);
        return f ? f[1] : a.replace(/\s+/g, ' ').slice(0, 60);
      };
      dep.messaging.add(
        `${kind} ${(kind === 'RabbitMQ' && args.length > 2 ? args.slice(0, 2) : args.slice(0, 1)).map(val).join(' / ')}, sent in ${t.name}#${m.name}`,
      );
    }
    const locals = Object.create(null);
    for (const x of `${m.params};${m.skel}`.matchAll(/\b([A-Z]\w*)(?:<[^;()=]*>)?\s+(\w+)\s*(?=[=;,)]|$)/g))
      locals[x[2]] = x[1];
    const fieldType = (name) => {
      for (let c = t, i = 0; c && i < 5; c = java.byName.get(c.supers[0]), i++)
        if (c.fields[name]) return c.fields[name];
      return null;
    };
    for (const x of m.skel.matchAll(/(?:\b(\w+)\s*(?:\.|::)\s*)?\b(\w+)\s*(?=\(|[,);]|$)/g)) {
      const isRef = m.skel.slice(x.index, x.index + x[0].length).includes('::');
      if (m.skel[x.index + x[0].length] !== '(' && !isRef) continue;
      const dot = x[1] === undefined && /\.\s*$/.test(m.skel.slice(0, x.index));
      if (dot) continue;
      const type =
        x[1] === undefined || x[1] === 'this' || x[1] === 'super'
          ? t.name
          : fieldType(x[1]) || locals[x[1]] || (java.byName.has(x[1]) ? x[1] : null);
      if (!type || /^(if|for|while|switch|catch|return|new|synchronized)$/.test(x[2])) continue;
      const found = java.method(type, x[2]);
      for (const f of found) visit(f, depth + 1);
      const c = java.byName.get(type);
      if (!found.length && c) {
        const r = /Repository\s*<\s*(\w+)/.exec(c.head);
        if (r) {
          entity(r[1], /^(save|insert|persist)/.test(x[2]) ? 'write' : 'read');
          flow.push({ name: `${type}#${x[2]} (built in)`, file: c.file, line: c.line, end: c.line });
        }
      }
    }
  };
  visit(start, 0);
  for (const n of dep.tables) dep.related.delete(n);
  dep.downstream = dep.downstream.filter(
    (d, i, a) => a.findIndex((e) => e.client === d.client && e.path === d.path) === i,
  );
  return {
    methods,
    flow: flow.filter((f, i, a) => a.findIndex((g) => g.name === f.name && g.line === f.line) === i),
    ...dep,
    tables: [...dep.tables],
    written: [...dep.tables].filter((n) => mode[n].has('write')),
    writeOnly: [...dep.tables].filter((n) => !mode[n].has('read')),
    related: [...dep.related],
    routines: [...dep.routines],
    calls: [...dep.calls],
    cache: [...dep.cache],
    messaging: [...dep.messaging],
  };
}

module.exports = { trace };
