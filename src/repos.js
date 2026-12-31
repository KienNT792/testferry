'use strict';
const fs = require('fs');
const path = require('path');
const { PLACEHOLDER, posix, read, isFile, walk } = require('./util');
const { SQL_EXT } = require('./sql');
const { HOME, WS, PROJECTS } = require('./paths');

const BUILD = ['pom.xml', 'build.gradle', 'build.gradle.kts'];
const DEPTH = 5;
// Words that say what kind of repository a folder is, not which service it belongs to.
const WORDS =
  /^(service|svc|srv|api|app|backend|be|component|comp|ct|test|tests|testing|auto|autotest|automation|qa|qe|e2e|db|database|sql|schema|oracle|postgres|postgresql|pg|repo|java)$/i;
const TEST_FOLDER = /(^|[-_. /])(qa|qe|e2e|test|tests|testing|autotest|automation)([-_. /]|$)/i;

const subdirs = (d) => {
  try {
    return fs
      .readdirSync(d, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !/^(\.|node_modules$|target$|build$|out$)/.test(e.name))
      .map((e) => path.join(d, e.name));
  } catch {
    return [];
  }
};
const hasMarker = (d) => fs.existsSync(path.join(d, '.git')) || BUILD.some((b) => isFile(path.join(d, b)));
const isRepo = (d) => hasMarker(d) || fs.readdirSync(d).some((f) => /\.sql$/i.test(f));

// The path as it is stored and shown: from the workspace, or complete when the folder lies outside.
function shortPath(dir) {
  const r = path.relative(WS, dir);
  return posix(r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r) ? dir : r || '.');
}
const words = (name) =>
  name
    .replace(/([a-z\d])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .split(/[-_. ]+/)
    .filter((w) => w && !WORDS.test(w));

function classify(dir) {
  const java = walk(dir, ['.java']);
  const sql = walk(dir, SQL_EXT);
  const inTest = java.filter((f) => /[\\/]src[\\/]test[\\/]/.test(f)).length;
  const build = BUILD.map((b) => path.join(dir, b))
    .filter(isFile)
    .map(read)
    .join('\n');
  const web = java.some((f) => /Controller\w*\.java$/.test(f) && !/[\\/]test[\\/]/.test(f));
  const named = TEST_FOLDER.test(shortPath(dir));
  const tool = /rest-?assured|karate|cucumber/i.test(build);
  let kind = 'other';
  if (java.length && tool && named) kind = 'test';
  else if (web) kind = 'service';
  else if (java.length && (tool || named || inTest * 2 > java.length)) kind = 'test';
  else if (sql.length > java.length) kind = 'db';
  else if (java.length) kind = 'java';
  const own = words(path.basename(dir));
  return {
    dir,
    path: shortPath(dir),
    kind,
    java: java.length,
    sql,
    // A folder such as billing/service is named after its parent.
    words: own.length ? own : words(path.basename(path.dirname(dir))),
  };
}

function scan(root = WS) {
  const visit = (d, depth) =>
    subdirs(d).flatMap((s) => {
      if (s === HOME || s === PROJECTS) return [];
      if (isRepo(s)) return [classify(s)];
      const inner = depth < DEPTH ? visit(s, depth + 1) : [];
      // A folder that holds nothing but folders of SQL files is one database repository.
      const onlySql = inner.length && inner.every((r) => r.kind === 'db' && !hasMarker(r.dir));
      return onlySql ? [classify(s)] : inner;
    });
  return visit(root, 1);
}

// The SQL file that creates the most objects is probably the init schema.
function guessInit(repo) {
  const master = repo.sql.find((f) => path.basename(f) === 'init.sql' && /^@@/m.test(read(f)));
  if (master) return posix(path.relative(repo.dir, path.dirname(master)));
  const l = repo.sql
    .filter((f) => /\.sql$/i.test(f))
    .map((f) => ({ f, n: (read(f).match(/^\s*CREATE\s/gim) || []).length }))
    .filter((x) => x.n > 2)
    .sort((a, b) => b.n - a.n);
  return l.length ? posix(path.relative(repo.dir, l[0].f)) : PLACEHOLDER;
}
// The Helm chart nearest to the root. Charts below "charts" are parts of another one.
function guessChart(dir) {
  const l = walk(dir, ['.yaml', '.yml'])
    .map((f) => posix(path.relative(dir, f)))
    .filter((f) => /(^|\/)Chart\.ya?ml$/.test(f) && !/(^|\/)charts\/[^/]+\/Chart/.test(f))
    .sort((a, b) => a.split('/').length - b.split('/').length);
  return l.length ? path.posix.dirname(l[0]) : '';
}
function guessTests(repo) {
  return (
    ['src/test/java', 'src/main/java'].find((d) =>
      walk(path.join(repo.dir, d), ['.java']).some((f) => /@(Test|ParameterizedTest)\b/.test(read(f))),
    ) || PLACEHOLDER
  );
}

module.exports = { hasMarker, shortPath, words, classify, scan, guessInit, guessTests, guessChart };
