'use strict';
const { PLACEHOLDER, read, isFile, uniq } = require('./util');
const { objName } = require('./sql');
const { servesPath } = require('./java');
const { trace } = require('./trace');
const { str } = require('./template');
const { json, placeholders, mask } = require('./project');
const { design, uncovered } = require('./design');
const { findTests, oldTests, at, same } = require('./old-tests');
const { NUMERIC, keyOf, outputs, tableState, routineState, routineTables, required } = require('./seed');

function checkSeed(pr, s, E, W) {
  // Seed rows against the init schema.
  const rows = [
    ...s.shared.seed.map((r) => ({ r, w: 'shared' })),
    ...s.cases.flatMap((c) => c.seed.map((r) => ({ r, w: `case ${c.id}` }))),
  ];
  const keys = new Map();
  const have = new Map();
  for (const { r, w } of rows) {
    const tn = objName(r.table || '');
    const tab = pr.init.table(tn);
    if (!tab) {
      E(`${w}: table ${tn} is not in the init schema`);
      continue;
    }
    if (!tab.columns.length) {
      W(`${w}: columns of ${tn} are unknown, not checked`);
      continue;
    }
    const row = Object.fromEntries(Object.entries(r.row || {}).map(([k, v]) => [objName(k), v]));
    for (const [k, v] of Object.entries(row)) {
      const c = tab.columns.find((x) => x.name === k);
      if (!c) {
        E(`${w}: ${tn}.${k} does not exist`);
        continue;
      }
      if (c.computed) E(`${w}: ${tn}.${k} is computed by the database. Remove it from the row`);
      const m = /(?:CHAR2?|VARYING|CHARACTER)\s*\(\s*(\d+)[^)]*\)(?!\s*\[)/.exec(c.type);
      if (m && v !== null && !String(v).startsWith('sql:') && String(v).length > Number(m[1]))
        E(`${w}: ${tn}.${k} is longer than ${m[1]}`);
      if (
        NUMERIC.test(c.type) &&
        v !== null &&
        typeof v === 'string' &&
        !v.startsWith('sql:') &&
        !/^-?\d+(\.\d+)?$/.test(v)
      )
        E(`${w}: ${tn}.${k} needs a number, got "${v}"`);
      if (typeof v === 'string' && !v.startsWith('sql:')) {
        if (/^BOOL/.test(c.type) && !/^(t|true|f|false|y|yes|n|no|on|off|0|1)$/i.test(v))
          E(`${w}: ${tn}.${k} needs true or false, got "${v}"`);
        if (/^UUID$/.test(c.type) && !/^[\da-f]{8}(-?[\da-f]{4}){3}-?[\da-f]{12}$/i.test(v))
          E(`${w}: ${tn}.${k} needs a UUID, got "${v}"`);
      }
      if (v === null && c.notNull) E(`${w}: ${tn}.${k} must not be null`);
    }
    for (const c of required(tab))
      if (row[c.name] === undefined && !(tab.pk.includes(c.name) && c.auto))
        E(`${w}: ${tn}.${c.name} is required`);
    const key = keyOf(r, tab);
    const lost = key.filter((k) => !tab.columns.some((c) => c.name === k));
    if (lost.length) E(`${w}: "key" names columns that ${tn} does not have: ${lost.join(', ')}`);
    else if (!key.length || key.some((k) => row[k] === undefined)) {
      const why = key.length
        ? `the row of ${tn} has no value for ${key.filter((k) => row[k] === undefined).join(', ')}`
        : `${tn} has no primary key`;
      const fix = `Add for example "key": ["${(tab.columns.find((c) => row[c.name] !== undefined) || { name: 'ID' }).name}"] to the seed row`;
      if (r.keep)
        E(`${w}: ${why}, so "keep" cannot find an existing row. ${key.length ? 'Add the value' : fix}`);
      else
        W(
          `${w}: ${why}, so testferry writes no DELETE and every run adds the row again. ${key.length ? 'Add the value' : fix}`,
        );
    } else {
      const k = `${tn}|${key.map((x) => row[x]).join('|')}`;
      if (keys.has(k))
        E(
          `${w}: same ${r.key ? '' : 'primary '}key in ${tn} as ${keys.get(k)}: ${key.map((x) => row[x]).join(', ')}`,
        );
      keys.set(k, w);
    }
    if (!have.has(tn)) have.set(tn, []);
    have.get(tn).push(row);
  }
  for (const { r, w } of rows) {
    const tab = pr.init.table(objName(r.table || ''));
    if (!tab) continue;
    const row = Object.fromEntries(Object.entries(r.row || {}).map(([k, v]) => [objName(k), v]));
    for (const f of tab.fks) {
      const v = f.columns.map((c) => row[c]);
      if (v.some((x) => x === undefined || x === null)) continue;
      const p = pr.init.table(f.table);
      const pk = p && p.pk.length === v.length ? p.pk : null;
      if (!(have.get(f.table) || []).some((x) => !pk || pk.every((k, i) => String(x[k]) === String(v[i]))))
        W(`${w}: ${tab.name}.${f.columns.join('+')} = ${v.join(', ')} has no parent row in ${f.table}`);
    }
  }
}
function csvRows(t, d) {
  const rows = [[]];
  let v = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          v += '"';
          i++;
        } else q = false;
      } else v += c;
    } else if (c === '"' && v === '') q = true;
    else if (c === d) {
      rows[rows.length - 1].push(v);
      v = '';
    } else if (c === '\n') {
      rows[rows.length - 1].push(v);
      v = '';
      rows.push([]);
    } else v += c;
  }
  if (v || rows[rows.length - 1].length) rows[rows.length - 1].push(v);
  return { rows: rows.filter((r) => r.length && r.join('') !== ''), open: q };
}

function checkAssertions(pr, n, s, e, ok, E, W) {
  // No assertion of the old tests may get lost.
  const old = oldTests(pr, e, s.oldTests);
  for (const k of s.oldTests || []) if (!old.some((o) => o.key === k)) E(`old test ${k} was not found`);
  let i = 0;
  if ((s.oldTests || []).length)
    for (const o of findTests(pr, e))
      if (!s.oldTests.includes(o.key)) W(`${o.key} also calls this endpoint but is not in "oldTests"`);
  for (const o of old) {
    const cs = s.cases.filter((c) => [].concat(c.oldTest || []).includes(o.key));
    if (!cs.length) E(`old test ${o.key} has no case`);
    for (const a of o.asserts) {
      const id = `A${++i}`;
      const note = (s.notes || {})[id];
      const lost = ok.lost.includes(`${n}.${id}`);
      if (lost || !cs.length) continue;
      if (note && /^LOST\b/i.test(note)) {
        E(
          `${id} is LOST (${o.key}: ${a.text}). A person must approve "${n}.${id}" in ${pr.rel(pr.k('approvals.json'))} ("lost")`,
        );
        continue;
      }
      if (a.kind === 'code' && a.value !== undefined) {
        if (!cs.some((c) => same(Number(c.expected.code), a.value)))
          E(
            `${id} expected code ${a.value} in ${o.key}, the case has ${cs.map((c) => c.expected.code).join(', ')}`,
          );
      } else if (a.kind === 'field') {
        const hit = cs.some(
          (c) =>
            same(at(c.expected.body, a.path), a.value) || same((c.expected.fields || {})[a.path], a.value),
        );
        if (!hit) E(`${id} ${a.path} = ${JSON.stringify(a.value)} in ${o.key} is not in the expected body`);
      } else if (!note)
        E(`${id} needs a note in "notes": where is it covered? ${o.key}: ${a.text.slice(0, 140)}`);
    }
    for (const c of cs)
      for (const [p, v] of Object.entries(c.expected.fields || {}))
        if (
          c.expected.body &&
          typeof c.expected.body === 'object' &&
          !same(at(c.expected.body, p), v) &&
          at(c.expected.body, p) !== undefined
        )
          E(`case ${c.id}: expected.fields.${p} contradicts expected.body`);
  }
}
function check(pr, n) {
  const out = [];
  const E = (t) => out.push(['ERROR', t]);
  const W = (t) => out.push(['WARN', t]);
  const raw = json(pr.caseFile(n));
  const open = placeholders(raw);
  if (open.length) {
    E(`${open.length} open "?": ${open.slice(0, 12).join(', ')}${open.length > 12 ? ', ...' : ''}`);
    return out;
  }
  const s = pr.spec(n);
  const ok = pr.approvals();
  const e = pr.endpoint(s.endpoint);
  const t = trace(pr.java, e.method);
  // Case ids are unique in the whole repository.
  const ids = new Map();
  for (const x of pr.names())
    for (const c of json(pr.caseFile(x)).cases || []) {
      if (ids.has(c.id) && (x === n || ids.get(c.id) === n))
        E(`case id ${c.id} is used twice (${ids.get(c.id)}, ${x})`);
      ids.set(c.id, x);
    }
  checkSeed(pr, s, E, W);
  // Where the expected values come from.
  for (const c of s.cases) {
    const f = String(c.expected.from || '');
    if (c.oldTest && f === 'old test') continue;
    if (/^spec\b.{3,}/.test(f)) continue;
    if (f === 'observed') {
      if (!(ok.observed || []).includes(`${n}.${c.id}`))
        E(
          `case ${c.id}: the expected values were taken from the running service. A person must approve "${n}.${c.id}" in ${pr.rel(pr.k('approvals.json'))} ("observed")`,
        );
    } else E(`case ${c.id}: set expected.from to "spec <ticket and criterion>" or "observed"`);
  }
  const silent = s.cases.filter((c) => !c.messages && /^2/.test(String(c.expected.code)));
  if (t.messaging.length && silent.length && !(s.notes || {}).messages)
    W(
      `the endpoint sends messages (${t.messaging.join('; ')}). Add "messages" to case ${silent.map((c) => c.id).join(', ')}, or say in "notes.messages" how the test covers them`,
    );
  if (s.cases.some((c) => c.messages && c.messages.length) && !pr.checksMessages)
    E('cases expect messages, but no template has {{#messages}}, so nothing would check them');
  const text = JSON.stringify(s);
  for (const [re, w] of [
    [/[\w.+-]+@(?!example\.|test\.)[\w-]+\.[a-z]{2,}/i, 'an e-mail address'],
    [/"(?:\+?84|0)[35789]\d{8}"/, 'a phone number'],
    [/"\d{12}"/, 'an identity number'],
  ]) {
    const m = re.exec(text);
    if (m) W(`the case contains what looks like ${w}: use invented data`);
  }
  // Test conditions that the code shows. A test without an old test has to cover them or say why not.
  const { conditions } = design(pr.java, e, t);
  const conditionIds = new Set(conditions.map((x) => x.id));
  for (const c of s.cases)
    for (const x of [].concat(c.covers || []))
      if (!conditionIds.has(x)) E(`case ${c.id}: "covers" names an unknown condition: ${x}`);
  for (const x of Object.keys(s.skipped || {}))
    if (!conditionIds.has(x)) W(`"skipped" names an unknown condition: ${x}`);
  const gaps = s.cases.every((c) => c.oldTest) ? [] : uncovered(conditions, s);
  if (gaps.length)
    W(
      `${gaps.length} of ${conditions.length} test conditions are not covered: ${gaps
        .slice(0, 8)
        .map((x) => x.id)
        .join('; ')}${gaps.length > 8 ? '; ...' : ''}`,
    );
  // Objects that the service needs.
  for (const x of uniq([...t.tables, ...t.routines.flatMap((r) => routineTables(pr, r))])) {
    const st = tableState(pr, x);
    if (st.startsWith('MISSING'))
      E(`table ${x} is missing in the init schema. Run: ${pr.cmd(`schema add ${x}`)}`);
    else if (st === 'NOT FOUND')
      W(
        `table ${x} is in neither the init schema nor the DB repository. To take it from the shared database: ${pr.cmd(`schema pull ${x}`)}`,
      );
  }
  for (const x of t.written) {
    const c = pr.cfg.cleanedTables || [];
    if (
      !c.includes('*') &&
      !c.includes(x) &&
      !(s.cleanup || []).some((q) => new RegExp(`\\b${x.replace(/\$/g, '\\$')}\\b`, 'i').test(q))
    )
      W(
        `the service writes rows to ${x}: add a DELETE for them to "cleanup", or list the table in "cleanedTables" in ${pr.conf} when a truncate procedure covers it`,
      );
  }
  for (const x of t.routines) {
    const st = routineState(pr, x);
    if (st.startsWith('MISSING'))
      E(`routine ${x} is missing in the init schema. Run: ${pr.cmd(`schema add ${x}`)}`);
    else if (st === 'NOT FOUND')
      W(
        `routine ${x} is in neither the init schema nor the DB repository. To take it from the shared database: ${pr.cmd(`schema pull ${x}`)}`,
      );
    else if (/FAKE/.test(st) && !ok.fakes.includes(x))
      E(
        `routine ${x} looks FAKE: it uses no table. A person must approve it in ${pr.rel(pr.k('approvals.json'))} ("fakes")`,
      );
    else if (/differs/.test(st)) W(`routine ${x} differs from the DB repository`);
  }
  // A request that is rejected by validation or security never reaches the other services.
  const rejected = (c) => [400, 401, 403].includes(Number(c.expected.code));
  for (const c of s.cases.filter((x) => !rejected(x)))
    for (const d of t.downstream)
      if (d.path !== PLACEHOLDER && !c.stubs.some((x) => servesPath(str(x.path), d.path)))
        W(`case ${c.id}: no stub for ${d.method} ${d.path}`);
  checkAssertions(pr, n, s, e, ok, E, W);
  // Generated files.
  for (const o of outputs(pr, s)) {
    const f = pr.p(o.file);
    if (!isFile(f)) {
      E(`${o.file} is not generated. Run: ${pr.cmd(`build ${n}`)}`);
      continue;
    }
    if (read(f) !== o.text)
      E(`${o.file} is not up to date or was edited by hand. Run: ${pr.cmd(`build ${n}`)}`);
    if (/\.csv$/i.test(o.file)) {
      const c = csvRows(o.text, pr.cfg.csvDelimiter || ',');
      if (c.open) E(`${o.file}: a quote is not closed`);
      const w = uniq(c.rows.map((r) => r.length));
      if (w.length > 1 && !pr.cfg.csvUnevenRows)
        E(`${o.file}: rows have different column counts (${w.join(', ')})`);
    }
    if (/\.json$/i.test(o.file)) {
      try {
        JSON.parse(o.text);
      } catch (x) {
        E(`${o.file}: ${x.message}`);
      }
    }
    if (mask(o.text) !== o.text) W(`${o.file} contains something that looks like a secret`);
  }
  return out;
}

module.exports = { checkSeed, csvRows, checkAssertions, check };
