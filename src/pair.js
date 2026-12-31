'use strict';
const fs = require('fs');
const path = require('path');
const { isFile, isDir, fail, write } = require('./util');
const { WS, PROJECTS, CMD, projectNames } = require('./paths');
const { json } = require('./project');
const { hasMarker, shortPath, classify, scan, guessInit, guessTests, guessChart } = require('./repos');
const {
  PAIRS,
  FIELDS,
  seal,
  loadPairs,
  savePairs,
  isConfirmed,
  oldPair,
  evidence,
  suggest,
} = require('./pairs');
const { DEFAULT_CONFIG, SAMPLE_TEMPLATES } = require('./setup');

const OPTION = { service: 'service', testRepo: 'tests', db: 'db' };
const LABEL = { service: 'service', testRepo: 'component tests', db: 'database' };
const quote = (v) => (/\s/.test(v) ? `"${v}"` : v);
const show = (p) => FIELDS.map((k) => `  ${LABEL[k].padEnd(16)} ${p[k] || 'none'}`).join('\n');
const command = (what, name, p) =>
  `${CMD} pair ${what} ${name} ${FIELDS.filter((k) => p[k])
    .map((k) => `--${OPTION[k]} ${quote(p[k])}`)
    .join(' ')}`;

// All pairs, together with the projects of older versions that still have the paths in config.json.
function allPairs() {
  const pairs = loadPairs();
  for (const n of projectNames())
    if (!pairs[n]) {
      const old = oldPair(json(path.join(PROJECTS, n, 'config.json')));
      if (old) pairs[n] = old;
    }
  return pairs;
}

const looksLikeRepo = (dir) => hasMarker(dir) || isDir(path.join(dir, 'src'));
// Turns the input of a person into a folder: quotes, "\" and complete Windows paths are fine.
function folder(input, field) {
  const text = String(input)
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2');
  if (!text) return '';
  const dir = path.resolve(WS, path.sep === '/' ? text.replace(/\\/g, '/') : text);
  if (!isDir(dir)) fail(`Folder not found: ${text} (searched in ${WS})`);
  if (field === 'db') return shortPath(dir);
  const inner = looksLikeRepo(dir) ? [] : scan(dir).filter((r) => r.java);
  if (inner.length)
    fail(
      `${shortPath(dir)} holds several repositories. Choose one:\n  ${inner.map((r) => r.path).join('\n  ')}`,
    );
  return shortPath(dir);
}
// What speaks for and against a pair.
function proof(name, p, pairs) {
  const lines = [];
  const dir = (k) => path.resolve(WS, p[k]);
  for (const k of ['service', 'testRepo']) if (!p[k]) fail(`Pair ${name} has no ${LABEL[k]} folder`);
  for (const k of FIELDS) if (p[k] && !isDir(dir(k))) fail(`Pair ${name}: folder not found: ${p[k]}`);
  if (p.service === p.testRepo) fail('Service and component tests are the same folder');
  const { all, called } = evidence(dir('service'), dir('testRepo'));
  lines.push(
    `  ${'evidence'.padEnd(16)} the tests call ${called.length} of ${all.length} endpoints of the service`,
  );
  if (called.length) lines.push(`  ${''.padEnd(16)} for example ${called.slice(0, 3).join(', ')}`);
  if (!all.length) lines.push('  WARN the service folder has no HTTP endpoint. Are the two folders swapped?');
  else if (!called.length)
    lines.push('  WARN no endpoint of the service is named in the tests. Check that they belong together');
  if (classify(dir('service')).kind === 'test')
    lines.push('  WARN the service folder looks like a test repository');
  for (const [other, o] of Object.entries(pairs))
    if (other !== name)
      for (const k of ['service', 'testRepo'])
        if (o[k] === p[k]) lines.push(`  WARN ${p[k]} also belongs to the pair ${other}`);
  if (!p.db)
    lines.push('  note no database repository: missing tables and procedures cannot be copied from it');
  return lines.join('\n');
}

// Makes the data folder of a project once its pair is confirmed. --like takes over a finished setup.
function createProject(name, p, like) {
  const dir = path.join(PROJECTS, name);
  const file = path.join(dir, 'config.json');
  const strip = (c) => Object.fromEntries(Object.entries(c).filter(([k]) => !FIELDS.includes(k)));
  if (isFile(file)) {
    const old = json(file);
    if (FIELDS.some((k) => k in old)) write(file, `${JSON.stringify(strip(old), null, 2)}\n`);
    return;
  }
  const from = like && path.join(PROJECTS, like);
  const cfg = like ? strip(json(path.join(from, 'config.json'))) : { ...DEFAULT_CONFIG };
  const repo = classify(path.resolve(WS, p.testRepo));
  // Paths of the other project stay only when they exist here too.
  if (!like || !isDir(path.join(repo.dir, cfg.tests))) cfg.tests = guessTests(repo);
  if (!like || !fs.existsSync(path.join(repo.dir, cfg.initSchema))) cfg.initSchema = guessInit(repo);
  const chart = guessChart(repo.dir);
  if (chart) cfg.cluster = { ...(cfg.cluster || {}), chart };
  else delete cfg.cluster;
  write(file, `${JSON.stringify(cfg, null, 2)}\n`);
  if (like) fs.cpSync(path.join(from, 'templates'), path.join(dir, 'templates'), { recursive: true });
  else for (const [f, t] of Object.entries(SAMPLE_TEMPLATES)) write(path.join(dir, f), t);
  write(
    path.join(dir, 'approvals.json'),
    `${JSON.stringify({ templates: false, fakes: [], lost: [], observed: [], dbTables: [], dbStructure: false, ignored: {} }, null, 2)}\n`,
  );
}

const nextUser = (name) =>
  console.log(`NEXT user: check the pair and confirm it\nRUN  ${CMD} pair confirm ${name}`);
const known = (pairs, name) =>
  pairs[name] ||
  fail(
    name
      ? `No pair ${name}. Pairs: ${Object.keys(pairs).join(', ') || 'none'}`
      : `Name the pair: ${Object.keys(pairs).join(', ') || 'there is none yet'}`,
  );
const checkName = (name, pairs) => {
  if (!/^[A-Za-z\d][\w-]*$/.test(name)) fail(`"${name}" is not a name: use letters, digits, "-" and "_"`);
  if (pairs[name])
    fail(`Pair ${name} exists already. Change it with: ${CMD} pair set ${name} --tests <folder>`);
};

const actions = {
  list() {
    const pairs = allPairs();
    const names = Object.keys(pairs).sort();
    if (names.length) console.log(`Pairs in ${shortPath(PAIRS)}:`);
    for (const n of names) {
      const missing = FIELDS.filter((k) => pairs[n][k] && !isDir(path.resolve(WS, pairs[n][k])));
      const state = missing.length ? 'MISSING' : isConfirmed(pairs[n]) ? 'ok' : 'CONFIRM';
      console.log(`${state.padEnd(8)} ${n}\n${show(pairs[n])}`);
    }
    const { found, left } = suggest(scan(), pairs);
    if (found.length) console.log(`${names.length ? '\n' : ''}Suggested, not saved:`);
    for (const p of found)
      console.log(
        `${p.name}\n${show(p)}\n  evidence         the tests call ${p.called} of ${p.all} endpoints\n  RUN ${command('add', p.name, p)}`,
      );
    if (left.length) {
      console.log('\nWithout a partner:');
      for (const r of left) console.log(`  ${(r.kind === 'test' ? 'tests' : r.kind).padEnd(8)} ${r.path}`);
    }
    const open = names.filter((n) => !isConfirmed(pairs[n]));
    console.log('');
    if (open.length) nextUser(open[0]);
    else if (found.length)
      console.log(
        `NEXT user: save all suggestions, or enter a pair by hand\nRUN  ${CMD} pair add --all\n     ${CMD} pair add`,
      );
    else if (left.length) console.log(`NEXT user: enter the missing pairs, if any\nRUN  ${CMD} pair add`);
    else if (names.length) console.log(`RUN  ${CMD} next`);
    else fail(`No repository found in ${WS}. Enter a pair by hand: ${CMD} pair add`);
  },
  async add(name, opt, ask) {
    const pairs = allPairs();
    if (opt.all) {
      const { found } = suggest(scan(), pairs);
      if (!found.length) fail('There is no suggestion to save');
      for (const p of found)
        pairs[p.name] = { service: p.service, testRepo: p.testRepo, db: p.db, confirmed: '' };
      savePairs(pairs);
      console.log(`Saved ${found.length} pairs, not confirmed yet: ${found.map((p) => p.name).join(', ')}`);
      if (ask) return actions.confirm(undefined, opt, ask);
      return nextUser(found[0].name);
    }
    const p = { service: '', testRepo: '', db: '', confirmed: '' };
    if (name) checkName(name, pairs);
    if (!ask && (!name || !opt.service || !opt.tests))
      fail(`Usage: ${CMD} pair add <name> --service <folder> --tests <folder> [--db <folder>]`);
    const questions = {
      service: 'Folder of the service repository: ',
      testRepo: 'Folder of the component test repository: ',
      db: 'Folder of the database repository, empty for none: ',
    };
    for (const k of FIELDS) {
      const given = opt[OPTION[k]];
      if (given !== undefined) p[k] = folder(given, k);
      else if (ask)
        p[k] = await repeat(
          ask,
          questions[k],
          (v) => folder(v, k) || (k === 'db' ? '' : fail('Please enter a folder')),
        );
    }
    if (!name) {
      const proposal = classify(path.resolve(WS, p.service)).words.join('-') || 'project';
      name = await repeat(ask, `Name of the pair [${proposal}]: `, (v) => {
        checkName(v || proposal, pairs);
        return v || proposal;
      });
    }
    pairs[name] = p;
    const text = proof(name, p, pairs);
    savePairs(pairs);
    console.log(`Saved, not confirmed yet: ${name}`);
    if (ask) return actions.confirm(name, opt, ask);
    console.log(`${show(p)}\n${text}`);
    nextUser(name);
  },
  async set(name, opt, ask) {
    const pairs = allPairs();
    const p = known(pairs, name);
    const given = FIELDS.filter((k) => opt[OPTION[k]] !== undefined);
    if (!given.length)
      fail(`Usage: ${CMD} pair set ${name} [--service <folder>] [--tests <folder>] [--db <folder>]`);
    const before = seal(p);
    for (const k of given) {
      p[k] = folder(opt[OPTION[k]], k);
      if (!p[k] && k !== 'db') fail(`--${OPTION[k]} needs a folder`);
    }
    if (seal(p) === before) return console.log(`Nothing changed: ${name}`);
    p.confirmed = '';
    const text = proof(name, p, pairs);
    savePairs(pairs);
    console.log(`Changed, not confirmed yet: ${name}`);
    if (ask) return actions.confirm(name, opt, ask);
    console.log(`${show(p)}\n${text}`);
    nextUser(name);
  },
  async confirm(name, opt, ask) {
    const pairs = allPairs();
    const open = name ? [name] : Object.keys(pairs).filter((n) => !isConfirmed(pairs[n]));
    if (!open.length) return console.log('All pairs are confirmed.');
    if (opt.yes && !name) fail('--yes needs the name of one pair');
    if (opt.like && !projectNames().includes(opt.like)) fail(`No project ${opt.like} to take the setup from`);
    if (opt.like === name && name) fail('--like needs another project');
    let last;
    for (const n of open) {
      const p = known(pairs, n);
      if (isConfirmed(p)) {
        console.log(`Already confirmed: ${n}`);
        continue;
      }
      console.log(`${n}\n${show(p)}\n${proof(n, p, pairs)}`);
      if (!opt.yes) {
        if (!ask) {
          console.log(`Not confirmed. A person confirms it with: ${CMD} pair confirm ${n} --yes`);
          last = 1;
          continue;
        }
        if (!/^(y|yes)$/i.test((await ask(`Do these folders belong together? [y/N] `)).trim())) {
          console.log(`Not confirmed. Change it with: ${CMD} pair set ${n} --tests <folder>\n`);
          last = 1;
          continue;
        }
      }
      createProject(n, p, opt.like || (ask && !opt.yes && (await chooseSetup(n, ask))));
      p.confirmed = seal(p);
      savePairs(pairs);
      console.log(`Confirmed: ${n}\nRUN  ${CMD} next -p ${n}\n`);
    }
    return last || 0;
  },
  remove(name) {
    const pairs = allPairs();
    known(pairs, name);
    if (isFile(path.join(PROJECTS, name, 'config.json')))
      fail(
        `${name} has cases and templates in ${shortPath(path.join(PROJECTS, name))}. Delete or move this folder first`,
      );
    delete pairs[name];
    savePairs(pairs);
    console.log(`Removed: ${name}. The repositories are unchanged.`);
  },
};
// A new project can start with the proven templates of another one.
async function chooseSetup(name, ask) {
  const config = (n) => path.join(PROJECTS, n, 'config.json');
  if (isFile(config(name))) return '';
  const ready = projectNames().filter((n) => {
    const f = path.join(PROJECTS, n, 'approvals.json');
    return isFile(f) && json(f).templates;
  });
  if (!ready.length) return '';
  const question = `Copy the templates of a finished project? ${ready.join(', ')}, or empty for none: `;
  return repeat(ask, question, (v) => (!v || ready.includes(v) ? v : fail(`No finished project ${v}`)));
}
// Asks again until the answer is accepted.
async function repeat(ask, question, check) {
  for (;;) {
    const answer = await ask(question);
    try {
      return check(answer.trim());
    } catch (e) {
      console.log(e.message);
    }
  }
}

function terminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+C or the end of the input stops without saving the open answer.
  rl.on('close', () => rl.done || process.exit(2));
  const ask = (q) => new Promise((resolve) => rl.question(q, resolve));
  ask.close = () => {
    rl.done = true;
    rl.close();
  };
  return ask;
}
const pairCommands = {
  async pair(pr, args, opt, ask = undefined) {
    const [action = 'list', name] = args;
    if (!Object.prototype.hasOwnProperty.call(actions, action))
      fail(`Usage: ${CMD} pair [list | add | set | confirm | remove] [name]`);
    if (action === 'list') return actions.list();
    const prompt = ask === undefined && !opt.yes ? terminal() : ask || null;
    try {
      return await actions[action](name, opt, prompt);
    } finally {
      if (prompt && prompt.close) prompt.close();
    }
  },
};

module.exports = { allPairs, repeat, terminal, pairCommands };
