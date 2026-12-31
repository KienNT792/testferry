'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { isFile, isDir, fail, write } = require('./util');
const { HOME } = require('./paths');
const { json } = require('./project');
const { repeat, terminal } = require('./pair');
const { unzip } = require('./unzip');

// Brings a downloaded version of testferry into the repository of a company and pushes it there. For computers that
// cannot clone from GitHub. The settings lie in the home folder, so that no internal address gets into a repository.

const SETTINGS = path.join(os.homedir(), '.testferry', 'update.json');
// The files of the last update. It shows which files are gone in the new version and which ones somebody edited.
const LIST = '.testferry-files.json';
const SKIP = /^(\.git|node_modules|coverage|testferry-projects)(\/|$)|^\.testferry-files\.json$/;

const same = (a, b) =>
  path.relative(fs.existsSync(a) ? fs.realpathSync(a) : a, fs.existsSync(b) ? fs.realpathSync(b) : b) === '';
// Line ends do not count: Git may change them when it writes the files on Windows.
const sum = (b) =>
  require('crypto')
    .createHash('sha1')
    .update(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
    .digest('hex')
    .slice(0, 12);

function git(dir, args, { quiet = true, may = false } = {}) {
  const r = spawnSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: quiet ? 'pipe' : ['inherit', 'inherit', 'inherit'],
  });
  if (r.error) fail(`Cannot start git: ${r.error.message}`);
  if (r.status && !may) fail(`git ${args[0]} failed${quiet ? `: ${r.stderr.trim()}` : ''}`);
  return r.status ? null : (r.stdout || '').trim();
}
function tree(dir, at = '') {
  return fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => {
    const rel = at ? `${at}/${e.name}` : e.name;
    if (SKIP.test(rel)) return [];
    return e.isDirectory() ? tree(dir, rel) : [[rel, fs.readFileSync(path.join(dir, rel))]];
  });
}
// The new version, from a ZIP file or from an unpacked folder.
function open(source) {
  let files;
  let commit = '';
  if (isDir(source)) files = tree(source);
  else {
    const zip = unzip(fs.readFileSync(source));
    commit = /^[a-f\d]{40}$/.test(zip.comment) ? zip.comment.slice(0, 7) : '';
    // GitHub puts everything into one folder.
    const top = zip.files.length ? zip.files[0][0].split('/')[0] : '';
    const all = zip.files.every(([f]) => f.startsWith(`${top}/`));
    files = zip.files.map(([f, b]) => [all ? f.slice(top.length + 1) : f, b]).filter(([f]) => !SKIP.test(f));
  }
  const map = new Map(files);
  let info = {};
  try {
    info = JSON.parse(map.get('package.json').toString('utf8'));
  } catch {
    // The message below says it.
  }
  if (info.name !== 'testferry' || !map.has('bin/testferry.js')) fail(`This is not testferry: ${source}`);
  return { files: map, version: info.version, commit };
}
function newestZip(dir) {
  const l = (isDir(dir) ? fs.readdirSync(dir) : [])
    .filter((f) => /^testferry-.*\.zip$/i.test(f))
    .map((f) => path.join(dir, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return l[0];
}
const older = (a, b) => {
  const [x, y] = [a, b].map((v) =>
    String(v)
      .split(/[.-]/)
      .map((n) => parseInt(n, 10) || 0),
  );
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] || 0) < (y[i] || 0);
  return false;
};
const versionOf = (dir) => {
  const f = path.join(dir, 'package.json');
  const p = isFile(f) ? json(f) : {};
  return p.name === 'testferry' ? p.version : '';
};

const clean = (v) => v.trim().replace(/^(["'])(.*)\1$/, '$2');
function checkRepo(v) {
  const dir = clean(v);
  if (!path.isAbsolute(dir)) fail('Please enter the complete path, for example C:\\work\\scripts\\testferry');
  if (isFile(dir)) fail(`This is a file: ${dir}`);
  if (isDir(dir) && fs.readdirSync(dir).length && !versionOf(dir) && !fs.existsSync(path.join(dir, '.git')))
    fail(`This folder holds something else: ${dir}`);
  return path.resolve(dir);
}
function checkRemote(v) {
  const url = clean(v);
  if (!url || /^-|[\r\n]/.test(url)) fail('Please enter the address of the Git repository');
  if (/^https?:\/\/[^/@]*:[^/@]*@/.test(url)) fail('Leave the password out of the address. Git asks for it');
  return url;
}

// The folder becomes a clone of the company repository. Files that are there already stay.
async function connect(repo, remote, askRemote) {
  if (fs.existsSync(path.join(repo, '.git'))) {
    const url = git(repo, ['remote', 'get-url', 'origin'], { may: true });
    if (!url) git(repo, ['remote', 'add', 'origin', remote || (await askRemote())]);
    else if (remote && remote !== url) {
      git(repo, ['remote', 'set-url', 'origin', remote]);
      console.log(`changed the address of origin`);
    }
    return;
  }
  const url = remote || (await askRemote());
  // Fail before anything is changed.
  git(os.homedir(), ['ls-remote', url]);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q']);
  git(repo, ['remote', 'add', 'origin', url]);
  const head = /^ref: (refs\/heads\/\S+)\s+HEAD/m.exec(
    git(repo, ['ls-remote', '--symref', 'origin', 'HEAD'], { may: true }) || '',
  );
  git(repo, ['symbolic-ref', 'HEAD', head ? head[1] : 'refs/heads/main']);
  git(repo, ['fetch', '-q', 'origin']);
  const branch = git(repo, ['symbolic-ref', '--short', 'HEAD']);
  if (git(repo, ['rev-parse', '--verify', '--quiet', `origin/${branch}`], { may: true })) {
    const empty = fs.readdirSync(repo).every((f) => f === '.git');
    git(repo, ['reset', '-q', ...(empty ? ['--hard'] : []), `origin/${branch}`]);
    git(repo, ['branch', '-q', `--set-upstream-to=origin/${branch}`]);
  }
  return true;
}

const updateCommands = {
  async update(pr, args, opt, ask = undefined) {
    const prompt = ask === undefined ? terminal() : ask;
    try {
      return await update(args, opt, prompt);
    } finally {
      if (prompt && prompt.close) prompt.close();
    }
  },
};
async function update(args, opt, ask) {
  const settings = isFile(SETTINGS) ? json(SETTINGS) : {};
  const need = async (text, check, option) => {
    if (!ask) fail(`Add ${option}, or run this command in a terminal`);
    return repeat(ask, text, check);
  };
  const repo = opt.repo
    ? checkRepo(opt.repo)
    : settings.repo && isDir(settings.repo)
      ? settings.repo
      : await need('Complete path of the folder for the company repository: ', checkRepo, '--repo <folder>');
  const askRemote = () => need('Address of the company Git repository: ', checkRemote, '--remote <address>');

  // An unpacked download updates the repository with itself. The repository looks for the newest download.
  const downloads = path.join(os.homedir(), 'Downloads');
  const source = args[0] ? path.resolve(clean(args[0])) : same(HOME, repo) ? newestZip(downloads) : HOME;
  if (!source) fail(`No testferry-*.zip in ${downloads}. Name the file: update <file>`);
  if (!fs.existsSync(source)) fail(`Not found: ${source}`);
  if (isDir(source) && same(source, repo))
    fail('This is the company repository itself. Name the downloaded ZIP file');
  const fresh = open(source);
  const from = versionOf(repo);
  console.log(
    `from    ${source}\nto      ${repo}\nversion ${from || 'none'} -> ${fresh.version}${fresh.commit ? ` (${fresh.commit})` : ''}`,
  );

  if (!git(isDir(repo) ? repo : os.homedir(), ['config', 'user.email'], { may: true }))
    fail(
      'Git does not know who you are. Run: git config --global user.email "you@example.com", and the same for user.name',
    );
  const first = await connect(repo, opt.remote ? checkRemote(opt.remote) : '', askRemote);
  write(SETTINGS, `${JSON.stringify({ repo }, null, 2)}\n`);
  if (!first) {
    const dirty = git(repo, ['status', '--porcelain']);
    if (dirty && !opt.force)
      fail(
        `The company repository has changes without a commit. Commit or remove them first:\n${dirty.split('\n').slice(0, 10).join('\n')}`,
      );
    // What others pushed in the meantime comes first.
    git(repo, ['fetch', '-q', 'origin']);
    const upstream = git(repo, ['rev-parse', '--abbrev-ref', '@{u}'], { may: true });
    if (upstream && git(repo, ['merge', '-q', '--ff-only', '@{u}'], { may: true }) === null)
      fail('The company repository and this folder went different ways. Merge them first');
  }
  const now = versionOf(repo);
  if (now && older(fresh.version, now) && !opt.force)
    fail(`${fresh.version} is older than ${now}. Use --force to go back`);

  const list = path.join(repo, LIST);
  const before = isFile(list) ? json(list).files : {};
  const at = (f) => path.join(repo, f);
  const edited = Object.keys(before).filter((f) => {
    if (!isFile(at(f))) return false;
    const mine = sum(fs.readFileSync(at(f)));
    return mine !== before[f] && !(fresh.files.has(f) && sum(fresh.files.get(f)) === mine);
  });
  if (edited.length && !opt.force)
    fail(
      `These files were changed in the company repository. The update would remove the changes. Use --force to do it:\n  ${edited.join('\n  ')}`,
    );

  const count = { new: 0, changed: 0, removed: 0 };
  const after = {};
  for (const [f, content] of fresh.files) {
    after[f] = sum(content);
    const there = isFile(at(f)) ? fs.readFileSync(at(f)) : null;
    if (there && sum(there) === after[f]) continue;
    count[there ? 'changed' : 'new']++;
    fs.mkdirSync(path.dirname(at(f)), { recursive: true });
    fs.writeFileSync(at(f), content);
  }
  for (const f of Object.keys(before))
    if (!fresh.files.has(f) && isFile(at(f))) {
      fs.rmSync(at(f));
      count.removed++;
    }
  write(list, `${JSON.stringify({ version: fresh.version, commit: fresh.commit, files: after }, null, 2)}\n`);
  console.log(`files   ${count.new} new, ${count.changed} changed, ${count.removed} removed`);

  git(repo, ['add', '-A']);
  if (git(repo, ['status', '--porcelain'])) {
    git(repo, [
      'commit',
      '-q',
      '-m',
      `Update testferry to ${fresh.version}${fresh.commit ? ` (${fresh.commit})` : ''}`,
    ]);
    console.log(`commit  ${git(repo, ['log', '-1', '--format=%h %s'])}`);
  } else console.log('commit  nothing to commit');
  reload(repo);
  if (opt['no-push']) {
    console.log(`push    skipped. Later: git -C "${repo}" push -u origin HEAD`);
    return 0;
  }
  if (git(repo, ['push', '-u', 'origin', 'HEAD'], { quiet: false, may: true }) === null) {
    console.log(
      `\nThe push failed, the commit is kept. Run update again to repeat it.\nIf the branch is protected, push another one and open a pull request:\n  git -C "${repo}" push origin HEAD:refs/heads/testferry-${fresh.version}`,
    );
    return 1;
  }
  console.log('push    ok');
  return 0;
}
// The new version writes its own Kiro skill, so it has to run in a new process.
function reload(repo) {
  const r = spawnSync(process.execPath, [path.join(repo, 'bin/testferry.js'), 'reload'], {
    cwd: repo,
    encoding: 'utf8',
  });
  console.log((r.status ? `reload  failed: ${r.stderr || r.error}` : r.stdout).trim());
}

module.exports = { SETTINGS, LIST, older, updateCommands };
