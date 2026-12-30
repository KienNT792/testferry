'use strict';
const fs = require('fs');
const path = require('path');
const { read, isFile, fail, write, uniq, walk } = require('./util');
const { closeParen, splitTop } = require('./sql');
const { Java, servesPath, strings } = require('./java');
const { endpoints } = require('./api');
const { PROJECTS } = require('./paths');

// pairs.json says which component test repository belongs to which service. It is the only place for these
// paths, so that a person can read, change and review the whole mapping at once.
const PAIRS = path.join(PROJECTS, 'pairs.json');
const FIELDS = ['service', 'testRepo', 'db'];
const slashes = (v) =>
  String(v || '')
    .trim()
    .replace(/\\/g, '/');
// The confirmation belongs to these exact paths. When somebody changes one of them, it is no longer valid.
const seal = (pair) =>
  require('crypto')
    .createHash('sha1')
    .update(FIELDS.map((k) => slashes(pair[k])).join('\n'))
    .digest('hex')
    .slice(0, 10);

function parse(file) {
  try {
    return JSON.parse(read(file));
  } catch (e) {
    return fail(`${file} is not valid JSON: ${e.message}. Write paths with "/", not with "\\"`);
  }
}
function loadPairs() {
  const list = isFile(PAIRS) ? parse(PAIRS) : {};
  const out = {};
  for (const [name, p] of Object.entries(list))
    out[name] = {
      ...Object.fromEntries(FIELDS.map((k) => [k, slashes(p && p[k])])),
      confirmed: (p && p.confirmed) || '',
    };
  return out;
}
function savePairs(pairs) {
  const sorted = Object.fromEntries(Object.entries(pairs).sort(([a], [b]) => (a < b ? -1 : 1)));
  write(PAIRS, `${JSON.stringify(sorted, null, 2)}\n`);
}
const isConfirmed = (pair) => Boolean(pair && pair.confirmed && pair.confirmed === seal(pair));

// Projects of version 0.4.0 have the paths in config.json. They count as pairs that nobody confirmed yet.
function oldPair(config) {
  if (!config.service && !config.testRepo) return null;
  const value = (v) => (v === '?' ? '' : slashes(v));
  return {
    service: value(config.service),
    testRepo: value(config.testRepo),
    db: value(config.db),
    confirmed: '',
  };
}

const DATA = ['.csv', '.json', '.properties', '.yml', '.yaml', '.feature', '.xml'];
const MAX_FILE = 500000;
const urlPaths = (texts) =>
  uniq(
    texts.flatMap((t) =>
      [...t.replace(/https?:\/\/[^/\s"']+/g, '').matchAll(/(?:\/[\w{}.$:%~-]+)+/g)].map((m) => m[0]),
    ),
  );
// Only what the tests pass to a call such as get(...) or post(...).
function calledPaths(java) {
  const texts = [];
  for (const t of java.types)
    for (const m of t.methods)
      for (const c of m.skel.matchAll(/\.\s*(?:get|post|put|delete|patch|request|url|uri)\s*\(/gi)) {
        const open = c.index + c[0].length - 1;
        const close = closeParen(m.skel, open);
        for (const [a] of splitTop(m.body.slice(open + 1, close), m.skel.slice(open + 1, close)))
          texts.push(java.str(a, t, 0, '{x}'));
      }
  return urlPaths(texts);
}
// Every URL path that a test repository mentions: in calls, constants and data files.
function testPaths(dir) {
  const java = new Java(dir);
  const texts = java.types.flatMap((t) => [
    ...strings(t.code),
    ...Object.values(t.constants).map((e) => java.str(e, t, 0, '{x}')),
  ]);
  for (const f of walk(dir, DATA)) if (fs.statSync(f).size <= MAX_FILE) texts.push(read(f));
  return uniq([...calledPaths(java), ...urlPaths(texts)]);
}
// Endpoints of the service that the tests call. This proves a pair better than the names of the folders.
function called(paths, eps) {
  const bySegment = new Map();
  for (const p of paths)
    for (const s of uniq(p.split('/').filter(Boolean))) {
      if (!bySegment.has(s)) bySegment.set(s, []);
      bySegment.get(s).push(p);
    }
  return eps.filter((p) => {
    const parts = p.split('/').filter(Boolean);
    const literal = parts.filter((s) => !/[{*]/.test(s)).pop();
    if (!literal) return false;
    return (bySegment.get(literal) || []).some(
      // The second form is a test that sets a base path once and then calls only the rest.
      (t) => servesPath(t, p) || (t.split('/').length > 2 && servesPath(p, t, true)),
    );
  });
}
const endpointPaths = (dir) => uniq(endpoints(new Java(dir)).map((e) => e.path));
function evidence(serviceDir, testDir) {
  const all = endpointPaths(serviceDir);
  return { all, called: called(testPaths(testDir), all) };
}
const similar = (a, b) => {
  const shared = a.filter((w) => b.includes(w)).length;
  return shared / Math.max(a.length, b.length, 1);
};

// Finds the partner of each service. A suggestion is made only when one repository is clearly the best.
function suggest(repos, pairs) {
  const used = new Set(Object.values(pairs).flatMap((p) => [p.service, p.testRepo]));
  const free = (kind) => repos.filter((r) => r.kind === kind && !used.has(r.path));
  const services = free('service').map((r) => ({ ...r, all: endpointPaths(r.dir) }));
  const tests = free('test').map((r) => ({ ...r, paths: testPaths(r.dir) }));
  const best = (list, score) => {
    const l = list.map((r) => ({ r, s: score(r) })).sort((a, b) => b.s - a.s);
    return l.length && l[0].s > 0 && (l.length === 1 || l[0].s > l[1].s) ? l[0].r : null;
  };
  const names = new Set(Object.keys(pairs));
  const out = [];
  for (const s of services) {
    const hits = new Map(tests.map((t) => [t, called(t.paths, s.all).length]));
    const name = (t) => {
      const v = similar(s.words, t.words);
      return v >= 0.5 ? v : 0;
    };
    const test = best(tests, (t) => (hits.get(t) + name(t)) / (s.all.length + 1));
    if (!test) continue;
    // Another service may fit this test repository better.
    if (
      services.some((o) => o !== s && called(test.paths, o.all).length > hits.get(test)) &&
      similar(s.words, test.words) < 1
    )
      continue;
    const dbs = repos.filter((r) => r.kind === 'db');
    const db = best(dbs, (d) => (similar(s.words, d.words) >= 0.5 ? similar(s.words, d.words) : 0));
    let id = s.words.join('-') || path.basename(s.dir).toLowerCase();
    if (names.has(id) || !/^[\w-]+$/.test(id)) id = s.path.replace(/[^\w-]+/g, '-').toLowerCase();
    names.add(id);
    out.push({
      name: id,
      service: s.path,
      testRepo: test.path,
      db: db ? db.path : '',
      all: s.all.length,
      called: hits.get(test),
    });
  }
  const paired = new Set(out.flatMap((p) => [p.service, p.testRepo]));
  return { found: out, left: [...services, ...tests].filter((r) => !paired.has(r.path)) };
}

module.exports = {
  PAIRS,
  FIELDS,
  slashes,
  seal,
  loadPairs,
  savePairs,
  isConfirmed,
  oldPair,
  calledPaths,
  testPaths,
  called,
  evidence,
  suggest,
};
