'use strict';
const path = require('path');
const { spawnSync } = require('child_process');
const { posix, read, isDir, uniq, fail } = require('./util');
const { files } = require('./cluster');

// Reads which parts the setup of a component test repository has: from the working tree, or from a branch that is
// not merged yet. Git is only read. Values never leave this file, only the kind of a part, its place and names.

const SETUP =
  /(^|\/)(Chart\.ya?ml|values[^/]*\.ya?ml|[^/]*Dockerfile[^/]*|Jenkinsfile[^/]*|(docker-)?compose[^/]*\.ya?ml|pom\.xml|build\.gradle(\.kts)?|[^/]+\.(sh|groovy|cmd|bat))$|\/templates\/.*\.(ya?ml|tpl)$/i;

function folderTree(dir, name = 'this repository') {
  const list = files(dir).map((f) => posix(path.relative(dir, f)));
  return { name, list, read: (f) => read(path.join(dir, f)) };
}
function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.error) fail(`Cannot start git: ${r.error.message}`);
  return r.status ? null : r.stdout.replace(/\r\n/g, '\n');
}
function branchTree(dir, ref) {
  const commit = /^-/.test(ref) ? null : git(dir, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  if (!commit) {
    const known = (git(dir, 'branch', '-a', '--format=%(refname:short)') || '').split('\n').filter(Boolean);
    fail(
      `No folder and no branch: ${ref}. Fetch it first with: git fetch${known.length ? `. Branches: ${known.slice(0, 12).join(', ')}` : ''}`,
    );
  }
  const list = git(dir, 'ls-tree', '-r', '-z', '--name-only', commit.trim()).split('\0').filter(Boolean);
  return {
    name: ref,
    branch: commit.trim(),
    list,
    read: (f) => git(dir, 'show', `${commit.trim()}:./${f}`) || '',
  };
}
// The state before the work on the reference started. Only a branch of this repository has one.
function commonBase(repo, tree) {
  const commit = tree.branch && git(repo, 'merge-base', 'HEAD', tree.branch);
  if (!commit) return null;
  const base = branchTree(repo, commit.trim());
  const files = new Set(base.list);
  return { ...base, has: (f) => files.has(f) };
}
// "like" is a folder, or a branch of the test repository.
const openTree = (repo, ws, like) =>
  isDir(path.resolve(ws, like)) ? folderTree(path.resolve(ws, like), like) : branchTree(repo, like);

const comment = (l) => /^\s*(#(?!!)|\/\/|\*|<!--|\{\{-?\s*\/\*)/.test(l);
const PARTS = {
  database: /oracle/i,
  redis: /redis/i,
  kafka: /kafka/i,
  rabbitmq: /rabbit/i,
  mountebank: /mountebank|\bmb\s+(start|--)/i,
  wiremock: /wiremock/i,
  mockserver: /mockserver/i,
  sqlserver: /mssql|sqlserver/i,
};
const COMMON = ['Deployment', 'StatefulSet', 'Service', 'ConfigMap', 'Job', 'Pod', 'List'];

function inspectTree(tree) {
  const setup = tree.list
    .filter((f) => SETUP.test(f) && !/(^|\/)(node_modules|target)\//.test(f))
    .map((f) => ({ f, lines: tree.read(f).split('\n') }));
  const find = (re, test = () => true) => {
    for (const { f, lines } of setup) {
      if (!test(f)) continue;
      const i = lines.findIndex((l) => re.test(l) && !comment(l));
      if (i !== -1) return `${f}:${i + 1}`;
    }
    return '';
  };
  const file = (re) => tree.list.find((f) => re.test(f)) || '';
  const charts = tree.list
    .filter((f) => /(^|\/)Chart\.ya?ml$/.test(f) && !/(^|\/)charts\//.test(f))
    .sort((a, b) => a.split('/').length - b.split('/').length);
  const chart = charts.length ? path.posix.dirname(charts[0]) : '';
  const deploys = (f) => (chart && f.startsWith(`${chart}/`)) || /compose[^/]*\.ya?ml$/i.test(f);
  const at = {
    chart: charts[0] || '',
    dockerfile: file(/(^|\/)[^/]*Dockerfile[^/]*$/i),
    jenkins: file(/(^|\/)Jenkinsfile[^/]*$/i),
    install: find(/\bhelm\b.*\b(install|upgrade)\b/),
    uninstall: find(/\bhelm\b.*\b(uninstall|delete)\b/),
    job: find(/^\s*kind:\s*Job\b/),
    serenity: find(/serenity/i, (f) => /(pom\.xml|\.gradle(\.kts)?|Jenkinsfile[^/]*|\.groovy)$/.test(f)),
  };
  // The line with the image says the most.
  for (const [k, re] of Object.entries(PARTS))
    at[k] =
      find(new RegExp(`(image|repository)["']?\\s*:.*(${re.source})`, 'i'), deploys) || find(re, deploys);
  const kinds = uniq(
    setup
      .filter((x) => deploys(x.f))
      .flatMap((x) => x.lines.map((l) => (/^kind:\s*(\w+)/.exec(l) || [])[1]).filter(Boolean)),
  );
  // The names of the variables that the Job passes to the tests. Not their values.
  const env = setup
    .filter((x) => deploys(x.f))
    .flatMap((x) => x.lines.join('\n').split(/^---\s*$/m))
    .filter((d) => /^\s*kind:\s*Job\b/m.test(d))
    .flatMap((d) => [...d.matchAll(/^\s*-\s*name:\s*["']?([A-Z][A-Z\d_]*)["']?\s*$/gm)].map((m) => m[1]));
  return {
    name: tree.name,
    chart,
    at,
    extra: kinds.filter((k) => !COMMON.includes(k)),
    env: uniq(env),
    // Where a Java class is, by its simple name.
    javaClass: (n) => tree.list.find((f) => f.endsWith(`/${n}.java`)) || '',
    has: (f) => tree.list.includes(f),
  };
}

const branch = (dir) => (git(dir, 'branch', '--show-current') || '').trim();
const protectedBranch = (dir) => (/^(master|main|develop|release)$/.test(branch(dir)) ? branch(dir) : '');

module.exports = { folderTree, branchTree, openTree, commonBase, inspectTree, protectedBranch };
