'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { HOME, BIN, Workspace, readJson, readText, writeText } = require('../support/workspace');
const { zip } = require('../support/zip');

const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const all = (dir) =>
  fs
    .readdirSync(path.join(HOME, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? all(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));

// A computer with a home folder, a workspace for Kiro, and an empty repository on the server of the company.
function company(t) {
  const w = new Workspace();
  t.after(() => w.remove());
  writeText(
    path.join(w.home, '.gitconfig'),
    '[user]\n  name = t\n  email = t@example.com\n[init]\n  defaultBranch = main\n',
  );
  w.server = w.path('server.git');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', w.server]);
  w.tool = w.path('work space/scripts/testferry');
  fs.mkdirSync(w.path('work space/.kiro'), { recursive: true });
  // Without the variable of the test, so that the tool looks for its workspace itself.
  w.start = (bin, ...args) => {
    const env = { ...process.env, HOME: w.home, USERPROFILE: w.home, GIT_CONFIG_NOSYSTEM: '1' };
    delete env.TESTFERRY_WORKSPACE;
    delete env.GIT_CONFIG_GLOBAL;
    const r = spawnSync(process.execPath, [bin, ...args], { cwd: w.dir, encoding: 'utf8', env });
    return { code: r.status, out: (r.stdout + r.stderr).replace(/\r\n/g, '\n') };
  };
  w.download = (version, change = {}, name = `testferry-${version}.zip`) => {
    const files = {};
    for (const f of ['package.json', 'update.cmd', ...all('bin'), ...all('src')])
      files[f] = readText(path.join(HOME, f));
    files['package.json'] = JSON.stringify({ name: 'testferry', version, bin: {} });
    for (const [f, text] of Object.entries(change)) {
      if (text === null) delete files[f];
      else files[f] = text;
    }
    const f = path.join(w.home, 'Downloads', name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const inner = Object.fromEntries(Object.entries(files).map(([k, v]) => [`testferry-main/${k}`, v]));
    fs.writeFileSync(f, zip(inner, { comment: 'abcdef0'.padEnd(40, '0') }));
    return f;
  };
  w.log = () => git(w.server, 'log', '--format=%s', 'main').split('\n');
  w.pushed = (f) => git(w.server, 'show', `main:${f}`);
  return w;
}
const own = (w) => path.join(w.tool, 'bin/testferry.js');

test('[REQ-27] moves a download into the company repository, commits, pushes and reloads', (t) => {
  const w = company(t);
  const file = w.download('0.8.0', { 'docs/old.md': 'old\n' });
  const first = w.start(BIN, 'update', file, '--repo', w.tool, '--remote', w.server);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /version none -> 0\.8\.0 \(abcdef0\)/);
  assert.match(first.out, /reload +no instructions for Kiro yet/);
  assert.match(first.out, /push +ok/);
  assert.deepEqual(w.log(), ['Update testferry to 0.8.0 (abcdef0)']);
  assert.equal(readJson(path.join(w.home, '.testferry/update.json')).repo, w.tool);
  assert.doesNotMatch(git(w.server, 'grep', '-l', '', 'main'), /server\.git/);

  // The workspace is in use, and somebody added a file for the company.
  assert.equal(w.start(own(w), 'init').code, 0);
  const skill = w.path('work space/.kiro/skills/testferry/SKILL.md');
  assert.match(readText(skill), /`(\.\/)?tf next/);
  assert.ok(fs.existsSync(w.path('work space/tf')));
  // A workspace from before the short command gets it with the update.
  for (const f of ['tf', 'tf.cmd']) fs.rmSync(w.path('work space', f), { force: true });
  writeText(path.join(w.tool, 'COMPANY.md'), 'ours\n');
  git(w.tool, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '-A');
  git(w.tool, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'ours');

  // The next time no argument is needed: the newest download counts.
  const later = w.download('0.9.0', {
    'src/guides/skill.md': 'new skill {CMD}\n',
    'docs/old.md': null,
    'docs/new.md': 'new\n',
  });
  fs.utimesSync(file, 1, 1);
  const second = w.start(own(w), 'update');
  assert.equal(second.code, 0, second.out);
  assert.ok(second.out.includes(later), second.out);
  assert.match(second.out, /version 0\.8\.0 -> 0\.9\.0/);
  assert.match(second.out, /files +1 new, 2 changed, 1 removed/);
  assert.match(second.out, /start a new Kiro session/);
  assert.match(readText(skill), /^new skill (\.\/)?tf$/m);
  assert.deepEqual(w.log(), [
    'Update testferry to 0.9.0 (abcdef0)',
    'ours',
    'Update testferry to 0.8.0 (abcdef0)',
  ]);
  assert.equal(w.pushed('COMPANY.md'), 'ours');
  assert.ok(!fs.existsSync(path.join(w.tool, 'docs/old.md')));

  const again = w.start(own(w), 'update');
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /nothing to commit/);
});

test('[REQ-27] takes over a copy that is no repository yet', (t) => {
  const w = company(t);
  const file = w.download('0.8.0');
  w.start(BIN, 'update', file, '--repo', w.path('a'), '--remote', w.server);
  // An old copy from a ZIP file, as people have it today.
  writeText(path.join(w.tool, 'package.json'), '{"name":"testferry","version":"0.7.4"}');
  writeText(path.join(w.tool, 'bin/testferry.js'), 'old');
  w.download('0.9.0');
  const r = w.start(
    BIN,
    'update',
    path.join(w.home, 'Downloads/testferry-0.9.0.zip'),
    '--repo',
    w.tool,
    '--remote',
    w.server,
  );
  assert.equal(r.code, 0, r.out);
  assert.equal(w.log().length, 2);
  assert.equal(git(w.tool, 'status', '--porcelain'), '');
});

test('[REQ-27] loses no change of the company and no commit', (t) => {
  const w = company(t);
  w.start(BIN, 'update', w.download('0.8.0'), '--repo', w.tool, '--remote', w.server);
  const next = w.download('0.9.0', { 'src/guides/skill.md': 'other\n' });
  const guide = path.join(w.tool, 'src/guides/skill.md');
  writeText(guide, 'our own text\n');
  const open = w.start(own(w), 'update', next);
  assert.equal(open.code, 2);
  assert.match(open.out, /changes without a commit/);
  git(w.tool, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qam', 'ours');
  const edited = w.start(own(w), 'update', next);
  assert.equal(edited.code, 2);
  assert.match(edited.out, /changed in the company repository[\s\S]*src\/guides\/skill\.md/);
  assert.equal(readText(guide), 'our own text\n');
  assert.equal(w.start(own(w), 'update', next, '--force', '--no-push').code, 0);
  assert.equal(readText(guide), 'other\n');
  assert.equal(w.log().length, 1, 'nothing was pushed');

  const back = w.start(own(w), 'update', path.join(w.home, 'Downloads/testferry-0.8.0.zip'));
  assert.match(back.out, /0\.8\.0 is older than 0\.9\.0/);

  // The server refuses, for example because the branch is protected.
  writeText(path.join(w.server, 'hooks/pre-receive'), '#!/bin/sh\nexit 1\n');
  fs.chmodSync(path.join(w.server, 'hooks/pre-receive'), 0o755);
  const refused = w.start(own(w), 'update', next);
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /push failed, the commit is kept[\s\S]*refs\/heads\/testferry-0\.9\.0/);
});

test('[REQ-27] explains wrong input before it changes anything', (t) => {
  const w = company(t);
  const file = w.download('0.8.0');
  writeText(w.path('docs/a.txt'), 'x');
  writeText(path.join(w.home, 'Downloads/other.zip'), 'no zip');
  const cases = [
    [['update', file], /Add --repo/],
    [['update', file, '--repo', w.tool], /Add --remote/],
    [['update', file, '--repo', 'relative'], /complete path/],
    [['update', file, '--repo', w.path('docs')], /holds something else/],
    [['update', file, '--repo', w.tool, '--remote', 'https://a:b@example.com/x.git'], /password/],
    [['update', file, '--repo', w.tool, '--remote', w.path('nowhere.git')], /ls-remote failed/],
    [['update', w.path('none.zip'), '--repo', w.tool], /Not found/],
    [['update', path.join(w.home, 'Downloads/other.zip'), '--repo', w.tool], /not a complete ZIP/],
    [['update', w.path('docs'), '--repo', w.tool], /not testferry/],
  ];
  for (const [args, message] of cases) {
    const r = w.start(BIN, ...args);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, message);
    assert.ok(!fs.existsSync(path.join(w.tool, '.git')), args.join(' '));
  }
});

test('[REQ-27] says when the skill in the workspace is from another version', (t) => {
  const w = company(t);
  w.start(BIN, 'update', w.download('0.8.0'), '--repo', w.tool, '--remote', w.server);
  w.start(own(w), 'init', '--guard=strict', '--mcp', 'db-one,db-two');
  assert.match(w.start(own(w), 'reload').out, /up to date/);
  fs.mkdirSync(w.path('work space/testferry-projects'), { recursive: true });
  writeText(w.path('work space/.kiro/skills/testferry/SKILL.md'), 'old');
  assert.match(w.start(own(w), 'next').out, /WARN The Kiro skill belongs to another version.*reload/);
  const hook = fs
    .readdirSync(w.path('work space/.kiro/hooks'))
    .map((f) => w.path('work space/.kiro/hooks', f))[0];
  const text = readText(hook);
  writeText(hook, text.replace(/testferry\.js/g, 'moved.js'));
  const r = w.start(own(w), 'reload');
  assert.match(r.out, /SKILL\.md[\s\S]*new Kiro session/);
  assert.equal(readText(hook), text);
  assert.doesNotMatch(w.start(own(w), 'next').out, /WARN/);
});
