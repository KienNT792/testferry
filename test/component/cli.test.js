'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { COMMANDS, OPTIONS, HELP, parse } = require('../../src/cli');
const { findWorkspace, commandLine, HOME } = require('../../src/paths');

test('[REQ-18] splits a command line into command, arguments and options', () => {
  assert.deepEqual(parse(['prep', 'POST /orders', '--name', 'X', '--old=A,B', '-p', 'shop']), {
    command: 'prep',
    args: ['POST /orders'],
    options: { name: 'X', old: 'A,B', p: 'shop' },
  });
  assert.deepEqual(parse(['--help']).options, { help: true });
  assert.equal(parse(['init', '--guard=strict']).options.guard, 'strict');
  assert.equal(parse(['dbquery', 'X', '--where', 'T: ID = -5']).options.where, 'T: ID = -5');
});

test('[REQ-18] rejects unknown options and missing values', () => {
  assert.throws(() => parse(['schema', 'add', 'X', '--wirte']), /Unknown option --wirte for "schema"/);
  assert.throws(() => parse(['prep', 'x', '--name']), /--name needs a value/);
  assert.throws(() => parse(['prep', 'x', '--name', '--old', 'A']), /--name needs a value/);
});

test('[REQ-18] documents every command and its options', () => {
  for (const c of Object.keys(COMMANDS)) {
    assert.ok(OPTIONS[c], `${c} has no list of options`);
    if (c !== 'guard') assert.match(HELP, new RegExp(`^  ${c}\\b`, 'm'), `${c} is not in the help`);
  }
});

test('[REQ-18] documents commands and has no broken links', () => {
  const read = (f) => fs.readFileSync(path.join(HOME, f), 'utf8');
  const commands = read('docs/commands.md');
  for (const [name, options] of Object.entries(OPTIONS)) {
    assert.ok(commands.includes('`' + name), `${name} is not in docs/commands.md`);
    for (const o of options)
      assert.ok(commands.includes(`--${o.replace('=', '')}`), `${name} --${o} is not in docs/commands.md`);
  }
  const pages = ['.', 'docs', 'examples/orders-workspace'].flatMap((d) =>
    fs
      .readdirSync(path.join(HOME, d))
      .filter((f) => f.endsWith('.md'))
      .map((f) => path.join(d, f)),
  );
  for (const page of pages)
    for (const [, link] of read(page).matchAll(/\]\((?!https?:|#)([^)#]+)[^)]*\)/g))
      assert.ok(fs.existsSync(path.join(HOME, path.dirname(page), link)), `${page}: ${link}`);
});

test('[REQ-01] finds the workspace from the current folder', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testferry-paths-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const deep = path.join(dir, 'a', 'b');
  fs.mkdirSync(deep, { recursive: true });
  const script = path.join(HOME, 'bin', 'testferry.js');
  // The folder of the project data wins, then the folder above the tool.
  assert.equal(findWorkspace({ env: {}, cwd: deep, script }), path.dirname(HOME));
  fs.mkdirSync(path.join(dir, 'testferry-projects'));
  assert.equal(findWorkspace({ env: {}, cwd: deep, script }), dir);
  assert.equal(findWorkspace({ env: { TESTFERRY_WORKSPACE: deep }, cwd: dir, script }), deep);
});

test('[REQ-01] finds the workspace when the tool lies in a folder below it', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testferry-deep-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'script', 'testferry');
  const script = path.join(home, 'bin', 'testferry.js');
  assert.equal(findWorkspace({ env: {}, cwd: dir, script, home }), path.join(dir, 'script'));
  fs.mkdirSync(path.join(dir, '.kiro'));
  assert.equal(findWorkspace({ env: {}, cwd: dir, script, home }), dir);
});

test('[REQ-01] uses the current folder when the tool was installed with npm', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'testferry-npm-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'node_modules', 'testferry', 'bin', 'testferry.js');
  assert.equal(findWorkspace({ env: {}, cwd: dir, script }), dir);
  assert.equal(commandLine(script), 'testferry');
  assert.match(commandLine(path.join(HOME, 'bin', 'testferry.js')), /^node .*bin\/testferry\.js"?$/);
});
