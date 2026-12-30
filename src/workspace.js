'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PLACEHOLDER, posix, read, isFile, isDir, fail, write, walk } = require('./util');
const { HOME, WS, PROJECTS, CMD, projectNames } = require('./paths');
const { Project } = require('./project');
const { mcpServers } = require('./dbquery');
const { HOOK, hookFile } = require('./guard');
const { DEFAULT_CONFIG, SAMPLE_TEMPLATES } = require('./setup');

const GUIDES = path.join(__dirname, 'guides');
const TOPICS = ['case', 'new', 'db', 'fail', 'setup'];
const guide = (name) =>
  read(path.join(GUIDES, `${name}.md`))
    .replace(/\{CMD\}/g, () => CMD)
    .replace(/\{WS\}/g, () => WS);
const BUILD = ['pom.xml', 'build.gradle', 'build.gradle.kts'];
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
const WORDS =
  /^(service|svc|srv|api|app|backend|be|component|comp|ct|test|tests|testing|auto|automation|qa|db|database|sql|schema|oracle|repo|java)$/i;

function classify(dir) {
  const java = walk(dir, ['.java']);
  const sql = walk(dir, ['.sql', '.prc', '.fnc', '.pkb', '.pks']);
  const inTest = java.filter((f) => /[\\/]src[\\/]test[\\/]/.test(f)).length;
  const build = BUILD.map((b) => path.join(dir, b))
    .filter(isFile)
    .map(read)
    .join('\n');
  const web = java.some((f) => /Controller\w*\.java$/.test(f) && !/[\\/]test[\\/]/.test(f));
  const kind = web
    ? 'service'
    : /rest-?assured|karate|cucumber/i.test(build) || (java.length && inTest * 2 > java.length)
      ? 'test'
      : sql.length > java.length
        ? 'db'
        : java.length
          ? 'java'
          : 'other';
  return { dir, name: path.basename(dir), kind, java: java.length, sql };
}
function scan() {
  const visit = (d, depth) =>
    subdirs(d).flatMap((s) => {
      if (s === HOME || s === PROJECTS) return [];
      if (isRepo(s)) return [classify(s)];
      const inner = depth < 2 ? visit(s, depth + 1) : [];
      // A folder that holds nothing but folders of SQL files is one database repository.
      const onlySql = inner.length && inner.every((r) => r.kind === 'db' && !hasMarker(r.dir));
      return onlySql ? [classify(s)] : inner;
    });
  const repos = visit(WS, 0);
  for (const r of repos) {
    const own = r.name
      .split(/[-_. ]+/)
      .filter((w) => !WORDS.test(w))
      .join('-')
      .toLowerCase();
    const parent = path.dirname(r.dir);
    r.key = own || (parent === WS ? r.name.toLowerCase() : path.basename(parent).toLowerCase());
    r.group = parent === WS ? null : path.basename(parent).toLowerCase();
  }
  return repos;
}
// The SQL file that creates the most objects is probably the init schema.
function guessInit(repo) {
  const l = repo.sql
    .filter((f) => /\.sql$/i.test(f))
    .map((f) => ({ f, n: (read(f).match(/^\s*CREATE\s/gim) || []).length }))
    .filter((x) => x.n > 2)
    .sort((a, b) => b.n - a.n);
  return l.length ? posix(path.relative(repo.dir, l[0].f)) : PLACEHOLDER;
}
function guessTests(repo) {
  return (
    ['src/test/java', 'src/main/java'].find((d) =>
      walk(path.join(repo.dir, d), ['.java']).some((f) => /@(Test|ParameterizedTest)\b/.test(read(f))),
    ) || PLACEHOLDER
  );
}
const rel = (f) => posix(path.relative(WS, f));

const workspaceCommands = {
  init(pr, args, opt) {
    const base = opt.global ? os.homedir() : WS;
    const f = path.join(base, '.kiro/skills/testferry/SKILL.md');
    write(f, guide('skill'));
    console.log(`write   ${f}`);
    if (opt.guard) {
      const s = typeof opt.mcp === 'string' ? opt.mcp.split(',') : mcpServers().map((x) => x.name);
      if (!s.length) fail('No database MCP server found. Name it with --mcp <server>');
      const h = path.join(base, '.kiro', HOOK);
      write(h, hookFile(s, opt.guard === 'strict'));
      console.log(
        `write   ${h}\n        blocks ${opt.guard === 'strict' ? 'everything except testferry queries' : 'everything except reading'} for: ${s.join(', ')}`,
      );
    }
    fs.mkdirSync(PROJECTS, { recursive: true });
    const ignore = path.join(PROJECTS, '.gitignore');
    if (!isFile(ignore)) write(ignore, '*/work/\n');
    console.log(`Workspace: ${WS}\nRun: ${CMD} scan`);
  },
  scan() {
    const repos = scan();
    if (!repos.length)
      fail(`No repositories in ${WS}. Put the testferry folder into the folder that holds them`);
    for (const r of repos)
      console.log(`${r.kind.padEnd(8)} ${rel(r.dir)} (${r.java} java, ${r.sql.length} sql) name: ${r.key}`);
    const done = projectNames();
    const keys = [...new Set(repos.filter((r) => r.kind === 'service').map((r) => r.group || r.key))];
    console.log('');
    for (const k of keys) {
      const m = pick(repos, k);
      const miss = ['service', 'db', 'test'].filter((x) => !m[x]);
      console.log(
        `${done.includes(k) ? 'added ' : 'add   '} ${CMD} add ${k}${miss.length ? ` ${miss.map((x) => `--${x === 'test' ? 'tests' : x} <folder>`).join(' ')}` : ''}`,
      );
    }
  },
  add(pr, args, opt) {
    const name = args[0];
    if (!name || !/^[\w-]+$/.test(name))
      fail('Usage: testferry add <name> [--service <folder>] [--db <folder>] [--tests <folder>]');
    if (projectNames().includes(name)) fail(`Project ${name} exists already`);
    const repos = scan();
    const m = pick(repos, name.toLowerCase());
    for (const [o, k] of [
      ['service', 'service'],
      ['db', 'db'],
      ['tests', 'test'],
    ])
      if (opt[o]) {
        const d = path.resolve(WS, opt[o]);
        if (!isDir(d)) fail(`Folder not found: ${opt[o]}`);
        m[k] = repos.find((r) => r.dir === d) || classify(d);
      }
    const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    if (m.service) cfg.service = rel(m.service.dir);
    if (m.db) cfg.db = rel(m.db.dir);
    if (m.test) {
      cfg.testRepo = rel(m.test.dir);
      cfg.tests = guessTests(m.test);
      cfg.initSchema = guessInit(m.test);
    }
    const dir = path.join(PROJECTS, name);
    write(path.join(dir, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
    for (const [f, t] of Object.entries(SAMPLE_TEMPLATES)) write(path.join(dir, f), t);
    write(
      path.join(dir, 'approvals.json'),
      JSON.stringify({ templates: false, fakes: [], lost: [], observed: [], dbTables: [] }, null, 2) + '\n',
    );
    console.log(`Project ${name}: ${rel(path.join(dir, 'config.json'))}`);
    for (const k of ['service', 'db', 'testRepo', 'tests', 'initSchema'])
      console.log(
        `  ${k.padEnd(10)} ${cfg[k] === PLACEHOLDER ? '? not found, set it in the config' : cfg[k]}`,
      );
    console.log('');
    require('./next').nextCommands.next(new Project(name), []);
  },
  guide(pr, args) {
    const topic = (args[0] || '').toLowerCase();
    if (!TOPICS.includes(topic)) fail(`Topics: ${TOPICS.join(', ')}`);
    console.log(guide(topic));
  },
};
// Service, database and test repository with the same name or in the same folder.
function pick(repos, key) {
  const of = (k) => {
    const l = repos.filter((r) => r.kind === k);
    const x = l.filter((r) => r.group === key || r.key === key);
    return x.length === 1
      ? x[0]
      : x.length
        ? undefined
        : l.filter((r) => r.name.toLowerCase().includes(key)).length === 1
          ? l.find((r) => r.name.toLowerCase().includes(key))
          : undefined;
  };
  return { service: of('service'), db: of('db'), test: of('test') };
}
module.exports = { workspaceCommands };
