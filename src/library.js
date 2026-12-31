'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { read, isFile, isDir, walk } = require('./util');
const { open, names } = require('./unzip');
const { readClass, listing } = require('./classfile');

// Test helpers often lie in a library of the company, not in the test repository. This finds the class in the local
// repository of Maven or Gradle and reads it there. The class file is always present, the sources only sometimes.

const FRAMEWORK =
  /^(java|javax|jakarta|jdk|sun|kotlin|scala|groovy|org|net|io|lombok|junit)\.|^com\.(fasterxml|google|sun|oracle|microsoft|jayway|github|squareup|typesafe)\./;
const subdirs = (d) => {
  try {
    return fs
      .readdirSync(d, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(d, e.name));
  } catch {
    return [];
  }
};
const jars = (d) => {
  try {
    return fs
      .readdirSync(d)
      .filter((f) => f.endsWith('.jar') && !/-(sources|javadoc|tests)\.jar$/.test(f))
      .map((f) => path.join(d, f));
  } catch {
    return [];
  }
};
const time = (f) => {
  try {
    return fs.statSync(f).mtimeMs;
  } catch {
    return 0;
  }
};
const newest = (l) => l.slice().sort((a, b) => time(b) - time(a))[0];

function mavenRoots() {
  const settings = path.join(os.homedir(), '.m2', 'settings.xml');
  const own = isFile(settings) && /<localRepository>\s*([^<]+?)\s*<\/localRepository>/.exec(read(settings));
  return [
    own && own[1].replace(/\$\{user\.home\}/g, os.homedir()),
    path.join(os.homedir(), '.m2', 'repository'),
  ].filter(Boolean);
}
// Libraries that the build files name, with their version when it can be read.
function declared(repo) {
  const poms = walk(repo, ['.xml'])
    .filter((f) => path.basename(f) === 'pom.xml')
    .map(read);
  const properties = new Map(
    poms.flatMap((p) => [...p.matchAll(/<([\w.-]+)>([^<>]+)<\/\1>/g)].map((m) => [m[1], m[2].trim()])),
  );
  const value = (v) => (v || '').replace(/\$\{([\w.-]+)\}/g, (m, k) => properties.get(k) || m).trim();
  const out = new Map();
  for (const p of poms)
    for (const [, d] of p.matchAll(/<(?:dependency|parent)>([\s\S]*?)<\/(?:dependency|parent)>/g)) {
      const get = (k) => value((new RegExp(`<${k}>([^<]*)</${k}>`).exec(d) || [])[1]);
      const key = `${get('groupId')}:${get('artifactId')}`;
      if (!out.has(key) || get('version'))
        out.set(key, { group: get('groupId'), artifact: get('artifactId'), version: get('version') });
    }
  return [...out.values()].filter((d) => d.group && d.artifact);
}

class Library {
  constructor(pr) {
    this.pr = pr;
    this.classes = new Map();
    this.jars = new Map();
    this.unknown = new Set();
    this.roots = mavenRoots();
    this.gradle = path.join(os.homedir(), '.gradle', 'caches', 'modules-2', 'files-2.1');
  }
  // Names of the classes in a jar, without its folders and ".class".
  content(jar) {
    if (!this.jars.has(jar)) {
      let list = [];
      try {
        list = names(jar);
      } catch {
        // Not readable. Another one may have the class.
      }
      this.jars.set(jar, new Set(list));
    }
    return this.jars.get(jar);
  }
  *candidates(name) {
    for (const l of [].concat(this.pr.cfg.libraries || [])) {
      const f = path.resolve(this.pr.repo, l);
      yield* isDir(f) ? walkJars(f) : [f];
    }
    this.declared ??= declared(this.pr.repo).filter((d) => !FRAMEWORK.test(`${d.group}.`));
    const later = [];
    for (const d of this.declared)
      for (const root of this.roots) {
        const at = path.join(root, ...d.group.split('.'), d.artifact);
        const exact = d.version && newest(jars(path.join(at, d.version)));
        if (exact) yield exact;
        else later.push(...subdirs(at).flatMap(jars));
      }
    if (later.length) yield newest(later);
    // Libraries of libraries: everything from the same company, the newest version of each.
    const [a, b] = name.split('.');
    for (const root of this.roots) yield* newestOfEach(path.join(root, a, b));
    for (const group of subdirs(this.gradle).filter((g) => path.basename(g).startsWith(`${a}.${b}`)))
      for (const artifact of subdirs(group)) {
        const l = subdirs(artifact).flatMap((v) => subdirs(v).flatMap(jars));
        if (l.length) yield newest(l);
      }
  }
  // A class by its complete name: "a.b.Outer$Inner".
  get(name) {
    if (!name || FRAMEWORK.test(name) || !name.includes('.')) return null;
    if (this.classes.has(name)) return this.classes.get(name);
    this.classes.set(name, null);
    const file = `${name.replace(/\./g, '/')}.class`;
    for (const jar of uniqueOf(this.candidates(name))) {
      if (!this.content(jar).has(file)) continue;
      try {
        const entry = open(fs.readFileSync(jar)).entries.find((e) => e.name === file);
        this.classes.set(name, { ...readClass(entry.read()), jar });
        this.used = (this.used || new Set()).add(jar);
      } catch {
        this.unknown.add(name);
      }
      return this.classes.get(name);
    }
    this.unknown.add(name);
    return null;
  }
  // For people and agents: the source code if the library has it, otherwise a list of what the class uses.
  show(name) {
    const c = this.get(name);
    if (!c) return null;
    const outer = name.replace(/\$.*/, '');
    const sources = c.jar.replace(/\.jar$/, '-sources.jar');
    if (isFile(sources)) {
      const file = `${outer.replace(/\./g, '/')}.java`;
      const entry = open(fs.readFileSync(sources)).entries.find((e) => e.name === file);
      if (entry)
        return { name: outer, java: true, text: entry.read().toString('utf8').replace(/\r\n/g, '\n') };
    }
    return { name, java: false, text: listing(c) };
  }
  // Settings that a helper reads by name, from the test repository and from the libraries in use.
  get settings() {
    const jarsNow = [...(this.used || [])];
    if (this._settings && this._settings.of === jarsNow.length) return this._settings.map;
    const map = new Map();
    const add = (f, text) => {
      for (const [k, v] of flat(f, text)) if (!map.has(k)) map.set(k, v);
    };
    for (const f of walk(this.pr.repo, ['.properties', '.yml', '.yaml', '.conf'])) add(f, read(f));
    for (const j of jarsNow)
      for (const e of open(fs.readFileSync(j)).entries)
        if (/\.(properties|ya?ml|conf)$/.test(e.name) && !/^META-INF\//.test(e.name))
          add(e.name, e.read().toString('utf8'));
    this._settings = { of: jarsNow.length, map };
    return map;
  }
}
function* uniqueOf(list) {
  const seen = new Set();
  for (const x of list) if (!seen.has(x)) yield (seen.add(x), x);
}
function walkJars(d, depth = 0) {
  return [...jars(d), ...(depth < 6 ? subdirs(d).flatMap((s) => walkJars(s, depth + 1)) : [])];
}
// A folder of an artifact has one folder for each version.
function* newestOfEach(d, depth = 0) {
  const below = subdirs(d);
  const found = below.flatMap(jars);
  if (found.length) yield newest(found);
  if (depth < 6) for (const s of below) if (!jars(s).length) yield* newestOfEach(s, depth + 1);
}
// Settings of a file as "a.b.c" and value. The format of serenity.conf nests with braces.
function flat(file, text) {
  const { settings } = require('./java');
  if (!/\.conf$/.test(file)) return settings(text.replace(/\r\n/g, '\n'), /\.properties$/.test(file));
  const out = [];
  const stack = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.replace(/^\s*(#|\/\/).*$/, '').trim();
    const start = /^([\w.-]+|"[^"]+")\s*[=:]?\s*\{$/.exec(l);
    if (start) stack.push(start[1].replace(/"/g, ''));
    else if (/^\}/.test(l)) stack.pop();
    else {
      const m = /^([\w.-]+|"[^"]+")\s*[=:]\s*"?([^"]*)"?,?$/.exec(l);
      if (m) out.push([[...stack, m[1].replace(/"/g, '')].join('.'), m[2].trim()]);
    }
  }
  return out;
}

module.exports = { Library, FRAMEWORK, mavenRoots, flat };
