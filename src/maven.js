'use strict';
const fs = require('fs');
const path = require('path');
const { read, isFile } = require('./util');
const { parse } = require('./pom');
const { mavenRoots } = require('./library');

// Which libraries a Maven project has, also through its libraries. It reads the pom files of the local repository, as
// Maven downloaded them. A file that is not there is left out, so the result may be incomplete, but never invented.

const child = (node, name) => node && node.kids.find((k) => k.name === name);
const text = (t, node) => (node ? t.slice(node.open, node.close).trim() : '');
const LIMIT = 600;

class Maven {
  constructor(repo) {
    this.repo = repo;
    this.roots = mavenRoots();
    this.poms = new Map();
  }
  file(group, artifact, version) {
    const rel = path.join(...group.split('.'), artifact, version, `${artifact}-${version}.pom`);
    return this.roots.map((r) => path.join(r, rel)).find(isFile);
  }
  // One pom with everything that it takes from its parents.
  load(file, depth = 0) {
    if (this.poms.has(file)) return this.poms.get(file);
    const t = read(file);
    const project = child(parse(t), 'project');
    const get = (n, k) => text(t, child(n, k));
    const parent = child(project, 'parent');
    const p = parent && {
      group: get(parent, 'groupId'),
      artifact: get(parent, 'artifactId'),
      version: get(parent, 'version'),
    };
    const near = p && path.join(path.dirname(file), get(parent, 'relativePath') || '../pom.xml');
    const at = p && (this.file(p.group, p.artifact, p.version) || (isFile(near) ? near : null));
    const up =
      at && depth < 8
        ? this.load(at, depth + 1)
        : { properties: new Map(), managed: new Map(), group: p && p.group, version: p && p.version };
    const properties = new Map(up.properties);
    for (const n of (child(project, 'properties') || { kids: [] }).kids) properties.set(n.name, text(t, n));
    const own = {
      group: get(project, 'groupId') || up.group || '',
      artifact: get(project, 'artifactId'),
      version: get(project, 'version') || up.version || '',
      properties,
      managed: new Map(up.managed),
      dependencies: [],
      plugins: [],
    };
    this.poms.set(file, own);
    for (const k of ['project', 'pom']) {
      properties.set(`${k}.version`, own.version);
      properties.set(`${k}.groupId`, own.group);
    }
    const list = (node) =>
      ((node && node.kids) || []).map((d) => ({
        group: this.value(own, get(d, 'groupId')),
        artifact: this.value(own, get(d, 'artifactId')),
        version: this.value(own, get(d, 'version')),
        scope: get(d, 'scope'),
        type: get(d, 'type'),
        optional: get(d, 'optional') === 'true',
      }));
    for (const d of list(child(child(project, 'dependencyManagement'), 'dependencies'))) {
      if (d.scope === 'import') {
        const bom = d.version && this.file(d.group, d.artifact, d.version);
        if (bom && depth < 8)
          for (const [k, v] of this.load(bom, depth + 1).managed)
            if (!own.managed.has(k)) own.managed.set(k, v);
      } else own.managed.set(`${d.group}:${d.artifact}`, d.version);
    }
    own.dependencies = list(child(project, 'dependencies'));
    own.plugins = list(child(child(project, 'build'), 'plugins'));
    return own;
  }
  value(pom, v, depth = 0) {
    return depth > 5
      ? v
      : v.replace(/\$\{([\w.-]+)\}/g, (m, k) =>
          pom.properties.has(k) ? this.value(pom, pom.properties.get(k), depth + 1) : m,
        );
  }
  // "group:artifact" -> { version, from }. "from" is the declared library that brings it.
  classpath() {
    if (this._classpath) return this._classpath;
    const out = new Map();
    const file = path.join(this.repo, 'pom.xml');
    const root = this.load(file);
    const queue = root.dependencies.map((d) => ({ ...d, from: '', depth: 0 }));
    for (let n = 0; queue.length && n < LIMIT; n++) {
      const d = queue.shift();
      const key = `${d.group}:${d.artifact}`;
      const version = d.depth ? root.managed.get(key) || d.version : d.version || root.managed.get(key) || '';
      if (out.has(key)) continue;
      out.set(key, { version, from: d.from });
      const pom = version && !/\$/.test(version) && this.file(d.group, d.artifact, version);
      if (!pom || d.depth > 5) continue;
      const own = this.load(pom);
      for (const x of own.dependencies)
        if (!x.optional && !/^(test|provided|system)$/.test(x.scope))
          queue.push({
            ...x,
            version: x.version || own.managed.get(`${x.group}:${x.artifact}`) || '',
            from: d.from || key,
            depth: d.depth + 1,
          });
    }
    return (this._classpath = out);
  }
  // The newest version of a library that Maven has downloaded already.
  downloaded(group, artifact) {
    const number = (v) => v.split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : -1));
    const list = this.roots.flatMap((r) => {
      const dir = path.join(r, ...group.split('.'), artifact);
      try {
        return fs.readdirSync(dir).filter((v) => isFile(path.join(dir, v, `${artifact}-${v}.jar`)));
      } catch {
        return [];
      }
    });
    return (
      list
        .filter((v) => !/(alpha|beta|rc|snapshot|-m\d)/i.test(v))
        .sort((a, b) => {
          const [x, y] = [number(a), number(b)];
          for (let i = 0; i < Math.max(x.length, y.length); i++)
            if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
          return 0;
        })[0] || ''
    );
  }
}

module.exports = { Maven };
