'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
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
