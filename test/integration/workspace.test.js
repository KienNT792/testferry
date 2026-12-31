'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { texts } = require('../../src/shortcut');
const { repositories, project, readText, writeJson } = require('../support/workspace');

test('[REQ-01] lists the repositories of the workspace', (t) => {
  const w = repositories(t);
  const scan = w.run('scan');
  assert.equal(scan.code, 0, scan.out);
  assert.match(scan.out, /service +orders-service/);
  assert.match(scan.out, /db +orders-db /);
  assert.match(scan.out, /tests +orders-component-test/);
});

test('[REQ-13] writes the instructions for the agent', (t) => {
  const w = repositories(t);
  const init = w.run('init');
  assert.equal(init.code, 0, init.out);
  const skill = readText(w.path('.kiro/skills/testferry/SKILL.md'));
  assert.match(skill, /^---\nname: testferry\n/);
  assert.doesNotMatch(skill, /\{CMD\}|\{WS\}/);
  assert.equal(readText(w.path('testferry-projects/.gitignore')), '*/work/\n');
  assert.equal(w.run('init', '--global').code, 0);
  assert.ok(fs.existsSync(path.join(w.home, '.kiro/skills/testferry/SKILL.md')));
  assert.match(w.run('guide', 'case').out, /shared\.seed/);
  assert.match(w.run('guide', 'x').out, /Topics: case, new, db, fail, setup/);
});

test('[REQ-13] writes a short command that is used in all hints', (t) => {
  const w = repositories(t);
  const windows = process.platform === 'win32';
  const tf = windows ? '(\\./)?tf' : '\\./tf';
  assert.match(w.run('init').out, new RegExp(`Run: ${tf} pair`));
  assert.match(
    readText(w.path('.kiro/skills/testferry/SKILL.md')),
    new RegExp(`\`${windows ? '' : './'}tf next`),
  );
  assert.match(w.run('pair').out, new RegExp(`RUN +${tf} pair add`));
  const run = (cwd, ...args) => {
    const env = { ...process.env, TESTFERRY_WORKSPACE: '', HOME: w.home, USERPROFILE: w.home };
    const command = path.relative(cwd, w.path('tf')) || 'tf';
    const r = windows
      ? spawnSync('cmd', ['/d', '/s', '/c', `"${command} ${args.join(' ')}"`], {
          cwd,
          env,
          encoding: 'utf8',
          windowsVerbatimArguments: true,
        })
      : spawnSync(`./${command}`, args, { cwd, env, encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  assert.match(run(w.dir, 'scan').out, /orders-service/);
  assert.match(run(w.path('orders-service'), 'scan').out, /orders-service/);
  assert.equal(run(w.dir, 'unknown').code, 2);

  // A command that somebody wrote by hand stays, and one that leads to another place is replaced.
  const f = w.path(windows ? 'tf.cmd' : 'tf');
  const written = readText(f);
  const own = `# mine\n${written}`;
  fs.writeFileSync(f, own);
  assert.doesNotMatch(w.run('reload').out, /[\\/]tf(\.cmd)?$/m);
  assert.equal(readText(f), own);
  fs.writeFileSync(f, 'node old/place/bin/testferry.js');
  assert.match(w.run('reload').out, /write +.*[\\/]tf(\.cmd)?$/m);
  assert.equal(readText(f), written);
  // Another program of the same name is not touched, and the hints use the long command.
  fs.writeFileSync(f, 'terraform');
  assert.match(w.run('init').out, /WARN .*is not from testferry[\s\S]*Run: node .*testferry\.js"? pair/);
  assert.equal(readText(f), 'terraform');
});

test('[REQ-13] writes both forms of the short command', () => {
  const { cmd, sh } = texts('/w/my tools/100%/testferry/bin/testferry.js', '/w');
  assert.equal(cmd, '@node "%~dp0my tools\\100%%\\testferry\\bin\\testferry.js" %*\r\n');
  assert.equal(sh, '#!/bin/sh\nexec node "$(dirname "$0")/my tools/100%/testferry/bin/testferry.js" "$@"\n');
  assert.equal(texts('/w/thư mục/testferry.js', '/w'), null);
});

test('[REQ-01] checks the setup of a project', (t) => {
  const w = project(t);
  const good = w.run('doctor');
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /3 endpoints/);
  w.edit('config.json', (c) => {
    c.initSchema = 'docker/missing.sql';
  });
  const bad = w.run('doctor');
  assert.equal(bad.code, 1);
  assert.match(bad.out, /ERROR .*"initSchema" does not exist: docker\/missing\.sql/);
});

test('[REQ-17] finds the database MCP server and prints no secrets', (t) => {
  const w = project(t);
  assert.match(w.run('doctor').out, /no database MCP server/);
  writeJson(w.path('.kiro/settings/mcp.json'), {
    mcpServers: {
      jira: { command: 'x' },
      'company-data': {
        command: '/tools/oracle-mcp',
        args: ['user/s3cret@db'],
        env: { PASSWORD: 's3cret' },
        autoApprove: ['run-sql'],
      },
      'old-db': { command: 'y', disabled: true },
    },
  });
  const { out } = w.run('doctor');
  assert.match(out, /database MCP: company-data \(workspace settings\)/);
  assert.match(out, /WARN +company-data runs run-sql without asking/);
  assert.doesNotMatch(out, /s3cret|jira|old-db/);
});

test('[REQ-20] reads and keeps files with Windows line ends', (t) => {
  const w = project(t);
  const init = w.tests('docker/init.sql');
  const controller = w.service('OrderController.java');
  for (const f of [init, controller]) fs.writeFileSync(f, readText(f).replace(/\n/g, '\r\n'));
  assert.match(w.run('plan').out, /3 endpoints/);
  assert.equal(w.run('schema', 'add', 'PKG_FEE', '--write').code, 0);
  assert.doesNotMatch(fs.readFileSync(init, 'utf8'), /[^\r]\n/);
});
