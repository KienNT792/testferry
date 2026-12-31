'use strict';
const fs = require('fs');
const path = require('path');
const { PLACEHOLDER, UserError, posix, read, isFile, fail, write, walk } = require('./util');
const { WS, PROJECTS, CMD, projectNames } = require('./paths');
const { loadSchema, Schema } = require('./sql');
const { Java, pathKey } = require('./java');
const { dialectOf } = require('./dialect');
const { mainDatabase } = require('./datasources');
const { inventory } = require('./api');
const { PAIRS, FIELDS, loadPairs, isConfirmed, oldPair } = require('./pairs');

function json(f) {
  try {
    return JSON.parse(read(f));
  } catch (e) {
    return fail(`${posix(f)} is not valid JSON: ${e.message}`);
  }
}
function placeholders(v, at = '') {
  if (v === PLACEHOLDER) return [at];
  if (!v || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) =>
    placeholders(x, Array.isArray(v) ? `${at}[${k}]` : at ? `${at}.${k}` : k),
  );
}
const SECRET = [
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, '[MASKED]'],
  [/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END)/g, '$1[MASKED]$2'],
  [/((?:password|passwd|secret|api[-_]?key|access[-_]?token)"?\s*[:=,]\s*")[^"]{3,}(")/gi, '$1[MASKED]$2'],
  [/(Bearer\s+)[\w.~+/-]{12,}/g, '$1[MASKED]'],
];
const mask = (t) => SECRET.reduce((s, [re, to]) => s.replace(re, to), t);

class Project {
  constructor(name) {
    this.name = name;
    this.dir = path.join(PROJECTS, name);
    if (!isFile(this.k('config.json')))
      fail(`Project "${name}" does not exist. Projects: ${projectNames().join(', ') || 'none'}`);
    const own = json(this.k('config.json'));
    this.pair = loadPairs()[name] || oldPair(own);
    this.confirmed = isConfirmed(this.pair);
    this.cfg = { ...own, ...(this.pair || {}) };
    this.conf = this.rel(this.k('config.json'));
    this.repo = path.resolve(WS, this.cfg.testRepo || '.');
  }
  // A file in the data folder of the project.
  k(rel) {
    return path.resolve(this.dir, rel);
  }
  // A file in the component test repository.
  p(rel) {
    return path.resolve(this.repo, rel);
  }
  // The path as shown to the user, from the workspace.
  rel(f) {
    return posix(path.relative(WS, f));
  }
  cmd(text) {
    return `${CMD} ${text} -p ${this.name}`;
  }
  need(key) {
    const v = this.cfg[key];
    const at = FIELDS.includes(key) ? this.rel(PAIRS) : this.conf;
    if (!v || v === PLACEHOLDER) fail(`${at}: fill "${key}"`);
    const bases = ['tests', 'initSchema'].includes(key) ? [this.repo, WS] : [WS];
    const f = bases.map((b) => path.resolve(b, v)).find((x) => fs.existsSync(x));
    return f || fail(`${at}: "${key}" does not exist: ${v}`);
  }
  // Do the templates check the messages that a case expects?
  get checksMessages() {
    return (this.cfg.outputs || []).some((o) => {
      const f = this.k(o.template);
      return isFile(f) && /\{\{#\s*(?:\w+\.)?messages\s*\}\}/.test(read(f));
    });
  }
  // Can the tests run on this machine?
  get canRun() {
    const c = this.cfg.commands;
    return Boolean(c && c.test && c.test !== PLACEHOLDER);
  }
  // Results of builds that ran somewhere else. The file can be shared with the team.
  results() {
    const f = this.k('results.json');
    return isFile(f) ? json(f) : { suites: {} };
  }
  saveResults(store) {
    write(this.k('results.json'), `${JSON.stringify(store, null, 2)}\n`);
  }
  // A result says nothing about files that changed after the build.
  dropResult(name) {
    const store = this.results();
    if (!store.suites[name]) return;
    delete store.suites[name];
    this.saveResults(store);
  }
  get java() {
    if (this._java) return this._java;
    this._java = new Java(this.need('service'));
    // PostgreSQL starts a function with a plain SELECT, so only the schema tells whether a name is one.
    this._java.isRoutine = (name) => this.dialect.key === 'postgres' && this.hasRoutine(name);
    return this._java;
  }
  hasRoutine(name) {
    return [() => this.init, () => this.db].some((schema) => {
      try {
        return ['FUNCTION', 'PROCEDURE'].some((kind) => schema().find(name, kind));
      } catch (e) {
        if (e instanceof UserError) return false;
        throw e;
      }
    });
  }
  // Oracle or PostgreSQL: "dbKind" of config.json, or what the service uses.
  get dialect() {
    if (this._dialect) return this._dialect;
    const own = this.cfg.dbKind;
    return (this._dialect =
      dialectOf(own || mainDatabase(this.java)) ||
      fail(`${this.conf}: "dbKind" must be "oracle" or "postgres"`));
  }
  get tests() {
    return (this._tests ??= new Java(this.need('tests')));
  }
  // Follows old tests through helper classes and libraries.
  get reach() {
    const { Library } = require('./library');
    const { Reach } = require('./reach');
    return (this._reach ??= new Reach(this.tests, new Library(this)));
  }
  get init() {
    return (this._init ??= loadSchema(this.need('initSchema'), this.dialect));
  }
  get db() {
    return (this._db ??= this.cfg.db ? loadSchema(this.need('db'), this.dialect) : new Schema([]));
  }
  get endpoints() {
    return this.api.all.filter((e) => !e.ignored);
  }
  // The whole HTTP API, with what a person left out and with the places that testferry cannot read.
  get api() {
    if (this._api) return this._api;
    const files = [].concat(this.cfg.openapi || []).map((f) => path.resolve(WS, f));
    for (const f of files) if (!isFile(f)) fail(`${this.conf}: "openapi" does not exist: ${this.rel(f)}`);
    const api = inventory(this.java, {
      extra: this.cfg.extraEndpoints,
      ignored: this.approvals().ignored,
      openapi: files,
      rel: (f) => this.rel(f),
    });
    if (api.problems.length) fail(`${this.conf}: ${api.problems.join('\n')}`);
    return (this._api = api);
  }
  endpoint(q) {
    const m = /^(GET|POST|PUT|DELETE|PATCH)\s+(\S+)$/i.exec(q.trim());
    const l = this.endpoints.filter((e) =>
      m
        ? e.verb === m[1].toUpperCase() && pathKey(e.path) === pathKey(m[2])
        : `${e.method.type.name}#${e.method.name}` === q,
    );
    if (!l.length) {
      const out = this.api.all.find((e) => m && e.ignored && e.key === `${m[1].toUpperCase()} ${m[2]}`);
      if (out) fail(`${out.key} is left out in approvals.json: ${out.ignored}`);
      const near = this.endpoints
        .filter((e) => m && pathKey(e.path).split('/').pop() === pathKey(m[2]).split('/').pop())
        .slice(0, 5)
        .map((e) => `${e.verb} ${e.path}`);
      fail(
        `Endpoint not found: ${q}${near.length ? `. Close: ${near.join(', ')}` : `. Run: ${this.cmd('explore')}`}`,
      );
    }
    return l[0];
  }
  caseFile(n) {
    return this.k(`cases/${n}.json`);
  }
  spec(n) {
    const f = this.caseFile(n);
    if (!isFile(f))
      fail(`No case file ${this.rel(f)}. Run: ${this.cmd(`prep "<METHOD /path>" --name ${n}`)}`);
    const load = (v) => {
      if (Array.isArray(v)) return v.map(load);
      if (!v || typeof v !== 'object') return v;
      if (typeof v.$file === 'string') {
        const g = this.p(v.$file);
        if (!isFile(g)) fail(`${n}.json: $file not found: ${v.$file}`);
        return /\.json$/i.test(g) ? json(g) : read(g);
      }
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, load(x)]));
    };
    const s = load(json(f));
    // The name becomes part of file names, Java code and the test command.
    if (!/^[A-Za-z]\w*$/.test(s.name || '')) fail(`${this.rel(f)}: "name" must be a valid Java name`);
    s.shared = s.shared || {};
    s.shared.seed = s.shared.seed || [];
    s.cases = s.cases || [];
    for (const c of s.cases) {
      c.seed = c.seed || [];
      c.stubs = c.stubs || [];
    }
    return s;
  }
  names() {
    return walk(this.k('cases'), ['.json']).map((f) => path.basename(f, '.json'));
  }
  approvals() {
    const f = this.k('approvals.json');
    return {
      templates: false,
      fakes: [],
      lost: [],
      observed: [],
      dbTables: [],
      dbStructure: false,
      ignored: {},
      ...(isFile(f) ? json(f) : {}),
    };
  }
  // One state file per case, so that several agents can work at the same time.
  state(n, patch) {
    const f = this.k(`work/state/${n}.json`);
    const s = isFile(f) ? json(f) : {};
    if (patch) {
      Object.assign(s, patch);
      write(f, JSON.stringify(s, null, 2));
    }
    return s;
  }
  // Files that testferry writes. They come from the case files, not only from the local state, so that a
  // fresh clone does not mistake a generated test for an old one.
  get generated() {
    if (this._gen) return this._gen;
    const { outputs } = require('./seed');
    const files = this.names().flatMap((n) => {
      const known = Object.keys(this.state(n).files || {});
      try {
        return known.concat(outputs(this, this.spec(n)).map((o) => o.file));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        return known; // The case or the templates are not complete yet.
      }
    });
    return (this._gen = new Set(files.map((f) => this.p(f))));
  }
}
const hash = (t) => require('crypto').createHash('sha1').update(t).digest('hex').slice(0, 12);
const caseName = (e) =>
  (e.owner || e.method.type).name.replace(/(Rest)?Controller(Impl)?$/, '') +
  e.method.name[0].toUpperCase() +
  e.method.name.slice(1);

module.exports = {
  json,
  placeholders,
  SECRET,
  mask,
  Project,
  hash,
  caseName,
};
