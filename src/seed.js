'use strict';
const { read, uniq, fail } = require('./util');
const { objName, sqlTables, verdict } = require('./sql');
const { str, render } = require('./template');
const { json, placeholders, hash } = require('./project');

function sqlValue(v, col) {
  if (v === null) return 'NULL';
  if (typeof v === 'string' && v.startsWith('sql:')) return v.slice(4).trim();
  const type = col ? col.type : '';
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
function dml(schema, rows) {
  const order = tableOrder(schema, uniq(rows.map((r) => objName(r.table))));
  const ins = [];
  const del = [];
  for (const n of order)
    for (const r of rows.filter((x) => objName(x.table) === n)) {
      const t = schema.table(n) || { columns: [], pk: [] };
      const col = (k) => t.columns.find((c) => c.name === objName(k));
      const e = Object.entries(r.row || {});
      const row = Object.fromEntries(e.map(([k, v]) => [objName(k), v]));
      const names = e.map(([k]) => objName(k)).join(', ');
      const values = e.map(([k, v]) => sqlValue(v, col(k))).join(', ');
      const keys = keyOf(r, t).every((k) => row[k] !== undefined) ? keyOf(r, t) : [];
      const where = keys.map((k) => `${k} = ${sqlValue(row[k], col(k))}`).join(' AND ');
      // Shared settings may exist already, and other tests need them: add them once and never delete them.
      if (r.keep && keys.length) {
        ins.push(
          `INSERT INTO ${n} (${names}) SELECT ${values} FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${n} WHERE ${where})`,
        );
        continue;
      }
      ins.push(`INSERT INTO ${n} (${names}) VALUES (${values})`);
      if (keys.length) del.unshift(`DELETE FROM ${n} WHERE ${where}`);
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
  const shared = dml(s, spec.shared.seed);
  const all = dml(s, [...spec.shared.seed, ...spec.cases.flatMap((c) => c.seed)]);
  all.cleanup = [...(spec.cleanup || []), ...all.cleanup];
  const cases = spec.cases.map((c) => {
    const d = dml(s, c.seed);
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
