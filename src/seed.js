'use strict';
const { read, uniq, fail } = require('./util');
const { objName, sqlTables, verdict } = require('./sql');
const { DIALECTS } = require('./dialect');
const { str, render } = require('./template');
const { json, placeholders, hash } = require('./project');

// A value for PostgreSQL. A text without a type takes the type of its column, so most values are simply quoted.
function pgValue(v, type) {
  const text = (t) => `'${t.replace(/'/g, "''")}'`;
  if (type.endsWith(']') && Array.isArray(v)) {
    const item = (x) =>
      x === null
        ? 'NULL'
        : Array.isArray(x)
          ? `{${x.map(item).join(',')}}`
          : typeof x === 'string'
            ? `"${x.replace(/[\\"]/g, '\\$&')}"`
            : String(x);
    return text(item(v));
  }
  if (/^JSON/.test(type)) {
    // A text that is JSON already stays as it is.
    if (typeof v === 'string')
      try {
        JSON.parse(v);
        return text(v);
      } catch {
        /* a plain text */
      }
    return text(JSON.stringify(v));
  }
  if (typeof v === 'object') return text(JSON.stringify(v));
  if (/^BOOL/.test(type) && typeof v === 'number') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'boolean') {
    if (!type || /^BOOL/.test(type)) return v ? 'TRUE' : 'FALSE';
    if (/^CHAR(ACTER)?\s*\(\s*1\s*\)/.test(type)) return v ? "'Y'" : "'N'";
    return NUMERIC.test(type) ? (v ? '1' : '0') : text(String(v));
  }
  if (typeof v === 'number') return !type || NUMERIC.test(type) ? String(v) : text(String(v));
  return text(v);
}
const NUMERIC =
  /^(NUMBER|INTEGER|FLOAT|SMALLINT|BIGINT|INT[248]?\b|NUMERIC|DECIMAL|REAL|DOUBLE|(SMALL|BIG)?SERIAL)(?!.*\])/;
function sqlValue(v, col, d = DIALECTS.oracle) {
  if (v === null) return 'NULL';
  if (typeof v === 'string' && v.startsWith('sql:')) return v.slice(4).trim();
  const type = col ? col.type : '';
  if (d.key === 'postgres') return pgValue(v, type);
  if (typeof v === 'string' && /^(DATE|TIMESTAMP)/.test(type)) {
    const m = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d(?::\d\d)?)(\.\d+)?)?$/.exec(v);
    if (!m) return `'${v.replace(/'/g, "''")}'`;
    if (!m[2]) return `DATE '${m[1]}'`;
    const time = m[2].length === 5 ? `${m[2]}:00` : m[2];
    return type.startsWith('DATE')
      ? `TO_DATE('${m[1]} ${time}', 'YYYY-MM-DD HH24:MI:SS')`
      : `TIMESTAMP '${m[1]} ${time}${m[3] || ''}'`;
  }
  if (typeof v === 'number') return /CHAR|CLOB/.test(type) ? `'${v}'` : String(v);
  if (typeof v === 'boolean') return /CHAR/.test(type) ? (v ? "'Y'" : "'N'") : v ? '1' : '0';
  return `'${(typeof v === 'object' ? JSON.stringify(v) : v).replace(/'/g, "''")}'`;
}
function tableOrder(schema, names) {
  const out = [];
  const seen = new Set();
  const visit = (n) => {
    if (seen.has(n)) return;
    seen.add(n);
    const t = schema.table(n);
    if (t) for (const f of t.fks) if (names.includes(f.table)) visit(f.table);
    out.push(n);
  };
  names.forEach(visit);
  return out;
}
// Turns seed rows into INSERT and DELETE statements: parents first, deletes in reverse.
// The columns that identify a row: the primary key, or "key" of the seed row for a table without one.
const keyOf = (r, t) => (r.key ? [].concat(r.key).map(objName) : t.pk);
function dml(schema, rows, d = DIALECTS.oracle) {
  const order = tableOrder(schema, uniq(rows.map((r) => objName(r.table))));
  const ins = [];
  const del = [];
  for (const n of order)
    for (const r of rows.filter((x) => objName(x.table) === n)) {
      const t = schema.table(n) || { columns: [], pk: [] };
      const into = t.sql || d.fold(n);
      const col = (k) => t.columns.find((c) => c.name === objName(k));
      const name = (k) => (col(k) || {}).sql || d.fold(objName(k));
      const e = Object.entries(r.row || {});
      const row = Object.fromEntries(e.map(([k, v]) => [objName(k), v]));
      const names = e.map(([k]) => name(k)).join(', ');
      const values = e.map(([k, v]) => sqlValue(v, col(k), d)).join(', ');
      // PostgreSQL refuses a value for such an identity column without these words.
      const own = e.some(([k]) => (col(k) || {}).always) ? 'OVERRIDING SYSTEM VALUE ' : '';
      const keys = keyOf(r, t).every((k) => row[k] !== undefined) ? keyOf(r, t) : [];
      const where = keys.map((k) => `${name(k)} = ${sqlValue(row[k], col(k), d)}`).join(' AND ');
      // Shared settings may exist already, and other tests need them: add them once and never delete them.
      if (r.keep && keys.length) {
        ins.push(
          `INSERT INTO ${into} (${names}) ${own}SELECT ${values}${d.key === 'oracle' ? ' FROM DUAL' : ''} WHERE NOT EXISTS (SELECT 1 FROM ${into} WHERE ${where})`,
        );
        continue;
      }
      ins.push(`INSERT INTO ${into} (${names}) ${own}VALUES (${values})`);
      if (keys.length) del.unshift(`DELETE FROM ${into} WHERE ${where}`);
    }
  return { insert: ins, cleanup: uniq(del) };
}
const pairs = (a) => {
  const o = [];
  for (let i = 0; i < a.length; i += 2) o.push([a[i], a[i + 1] === undefined ? '' : a[i + 1]]);
  return o;
};
function context(pr, spec) {
  const s = pr.init;
  const [method, url] = spec.endpoint.split(/\s+/);
  const shared = dml(s, spec.shared.seed, pr.dialect);
  const all = dml(s, [...spec.shared.seed, ...spec.cases.flatMap((c) => c.seed)], pr.dialect);
  all.cleanup = [...(spec.cleanup || []), ...all.cleanup];
  const cases = spec.cases.map((c) => {
    const d = dml(s, c.seed, pr.dialect);
    return {
      ...c,
      caseId: c.id,
      caseName: c.name,
      headerList: Object.entries((c.request || {}).headers || {}).map(([k, v]) => ({ header: k, value: v })),
      dml: d.insert,
      dmlPairs: pairs(d.insert),
      cleanup: d.cleanup,
      cleanupPairs: pairs(d.cleanup),
    };
  });
  const ctx = {
    ...spec,
    suite: spec.name,
    method,
    path: url,
    cases,
    sharedDml: shared.insert,
    sharedDmlPairs: pairs(shared.insert),
    dml: all.insert,
    dmlPairs: pairs(all.insert),
    cleanup: all.cleanup,
    cleanupPairs: pairs(all.cleanup),
  };
  if (pr.cfg.testClass) ctx.testClass = render(pr.cfg.testClass, ctx, 'testClass');
  return ctx;
}
// A stub with its path and its query apart. The query may stand in the path or in "query".
function stubOf(x) {
  const [urlPath, text = ''] = String(x.path || '').split('?');
  const query = { ...Object.fromEntries(new URLSearchParams(text)), ...(x.query || {}) };
  const names = Object.keys(query);
  return {
    ...x,
    urlPath,
    query: names.length ? query : undefined,
    queryList: names.map((name) => ({ name, value: String(query[name]) })),
  };
}
function outputs(pr, spec) {
  const ctx = context(pr, spec);
  const out = [];
  for (const o of pr.cfg.outputs || []) {
    const tpl = read(pr.k(o.template));
    const add = (c) => out.push({ file: render(o.path, c, o.path), text: render(tpl, c, o.template) });
    if (o.per === 'case') ctx.cases.forEach((c) => add([ctx, c]));
    else if (o.per === 'stub')
      ctx.cases.forEach((c) =>
        c.stubs.forEach((x, i) => add([ctx, c, { ...x, stub: stubOf(x), stubIndex: i + 1 }])),
      );
    else add([ctx]);
  }
  const dup = out.map((o) => o.file).filter((f, i, a) => a.indexOf(f) !== i);
  if (dup.length) fail(`Two outputs write the same file: ${uniq(dup).join(', ')}`);
  return out;
}

const table = (head, rows) =>
  [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => ' --- ').join('|')}|`,
    ...rows.map((r) => `| ${r.map((c) => str(c).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`),
  ].join('\n');
const PROGRAM = /^(PROCEDURE|FUNCTION|PACKAGE|PACKAGE BODY)$/;
function tableState(pr, n) {
  return pr.init.find(n) ? 'IN INIT' : pr.db.find(n) ? 'MISSING, in DB repo' : 'NOT FOUND';
}
function routineObject(schema, n) {
  const p = n.split('.');
  return (
    schema.find(p[p.length - 1]) ||
    (p.length > 1 && (schema.find(p[p.length - 2], 'PACKAGE BODY') || schema.find(p[p.length - 2]))) ||
    null
  );
}
function routineState(pr, n) {
  const o = routineObject(pr.init, n);
  return o
    ? PROGRAM.test(o.kind)
      ? {
          SAME: 'IN INIT, same as DB repo',
          DIFFERENT: 'IN INIT, differs from DB repo',
          'FAKE?': 'IN INIT, FAKE? uses no table',
          'NOT IN DB': 'IN INIT, not in DB repo',
        }[verdict(o, pr.db)]
      : 'IN INIT'
    : routineObject(pr.db, n)
      ? 'MISSING, in DB repo'
      : 'NOT FOUND';
}
function routineTables(pr, n) {
  const o = routineObject(pr.db, n) || routineObject(pr.init, n);
  return o && PROGRAM.test(o.kind) ? sqlTables(o.text) : [];
}
const required = (t) => t.columns.filter((c) => t.pk.includes(c.name) || (c.notNull && !c.auto));

function stage(pr, n) {
  const t = read(pr.caseFile(n));
  const h = hash(t);
  const s = pr.state(n);
  if (placeholders(json(pr.caseFile(n))).length) return 'to fill';
  // The result of a build counts more than a run on this machine.
  const r = pr.results().suites[n];
  if (r && r.hash === h) {
    const has = (x) => Object.values(r.cases).some((c) => c.status === x);
    if (has('failed')) return 'failed';
    if (has('blocked')) return 'blocked';
    return has('skipped') || has('not run') ? 'partly run' : 'passed';
  }
  if (s.failed === h) return 'failed';
  if (s.passed === h) return pr.cfg.cluster ? 'waiting' : 'passed';
  if (s.checked === h) return pr.cfg.cluster && !pr.canRun ? 'waiting' : 'checked';
  return 'filled';
}

module.exports = {
  NUMERIC,
  keyOf,
  sqlValue,
  tableOrder,
  dml,
  pairs,
  context,
  outputs,
  table,
  PROGRAM,
  tableState,
  routineObject,
  routineState,
  routineTables,
  required,
  stage,
};
