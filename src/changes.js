'use strict';
const { isFile, write } = require('./util');
const { trace } = require('./trace');
const { json, hash } = require('./project');
const { stage } = require('./seed');
const { returnType, parameters, shape, unfinished } = require('./shape');

const squash = (t) => t.replace(/\s+/g, '');
// Fingerprint of everything an endpoint runs through: methods, SQL objects and data types.
function fingerprint(pr, e, t = trace(pr.java, e.method)) {
  const notes = new Map();
  for (const x of [returnType(e.method), ...parameters(e.method).map((p) => p.type)])
    if (x) shape(pr.java, x, {}, [], notes);
  const o = {};
  for (const m of t.methods)
    o[`${m.type.name}#${m.name}`] = hash(
      (o[`${m.type.name}#${m.name}`] || '') + squash(m.annotations + m.params + m.body),
    );
  for (const [k, v] of notes) o[`type ${k}`] = hash(squash(v));
  o.sql = hash([...t.tables, ...t.routines].sort().join());
  return o;
}
const lockFile = (pr, n) => pr.k(`locks/${n}.json`);
function lockDiff(pr, n, now) {
  const f = lockFile(pr, n);
  if (!isFile(f)) return null;
  const old = json(f);
  return [...new Set([...Object.keys(old), ...Object.keys(now)])]
    .filter((k) => old[k] !== now[k])
    .map((k) => `${k} ${old[k] === undefined ? 'added' : now[k] === undefined ? 'removed' : 'changed'}`);
}
const saveLock = (pr, n, now) => write(lockFile(pr, n), JSON.stringify(now, null, 1) + '\n');

function changes(pr) {
  const f = pr.k('known.json');
  const first = !isFile(f);
  const keys = pr.endpoints.map((e) => `${e.verb} ${e.path}`);
  if (first) write(f, JSON.stringify(keys.slice().sort(), null, 1) + '\n');
  const known = new Set(first ? keys : json(f));
  const cases = pr.names().map((n) => ({ n, endpoint: json(pr.caseFile(n)).endpoint }));
  const r = { first, ready: [], waiting: [], changed: [], removed: [] };
  for (const c of cases) {
    const e = pr.endpoints.find((x) => `${x.verb} ${x.path}` === c.endpoint);
    if (!e) {
      r.removed.push(c);
      continue;
    }
    const d = lockDiff(pr, c.n, fingerprint(pr, e));
    if (d && d.length) r.changed.push({ ...c, diff: d, stage: stage(pr, c.n) });
  }
  for (const e of pr.endpoints) {
    const k = `${e.verb} ${e.path}`;
    if (known.has(k) || cases.some((c) => c.endpoint === k)) continue;
    const u = unfinished(trace(pr.java, e.method).methods);
    (u.length ? r.waiting : r.ready).push({ key: k, open: u });
  }
  return r;
}
const changesCommands = {
  changes(pr, args, opt) {
    const r = changes(pr);
    if (r.first)
      console.log(
        `First run: ${pr.endpoints.length} endpoints are now the known list (${pr.rel(pr.k('known.json'))}). Endpoints added later show up here as new.`,
      );
    for (const x of r.ready) console.log(`NEW       ${x.key}`);
    for (const x of r.waiting) console.log(`NOT READY ${x.key}: open code in ${x.open.join(', ')}`);
    for (const x of r.changed)
      console.log(
        `CHANGED   ${x.endpoint} (${x.n}): ${x.diff.slice(0, 6).join(', ')}${x.diff.length > 6 ? `, +${x.diff.length - 6} more` : ''}`,
      );
    for (const x of r.removed)
      console.log(`REMOVED   ${x.endpoint} (${x.n}): the service has no such endpoint`);
    if (!r.ready.length && !r.waiting.length && !r.changed.length && !r.removed.length)
      console.log('No changes.');
    return opt.check && (r.ready.length || r.changed.length || r.removed.length) ? 1 : 0;
  },
};
module.exports = { fingerprint, lockDiff, saveLock, changes, changesCommands };
