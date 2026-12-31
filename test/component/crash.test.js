'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { COMMANDS, main } = require('../../src/cli');

test('[REQ-18] [REQ-17] reports its own bugs without paths of the user', async (t) => {
  const original = COMMANDS.scan;
  t.after(() => {
    COMMANDS.scan = original;
  });
  COMMANDS.scan = () => {
    const e = new TypeError('x is not a function');
    e.stack =
      'TypeError: x\n    at Java.str (C:\\Users\\me\\ws\\testferry\\src\\java.js:238:21)\n    at node:internal/x:1';
    throw e;
  };
  const lines = [];
  t.mock.method(console, 'error', (l) => lines.push(l));
  assert.equal(await main(['scan']), 3);
  assert.match(lines[0], /^testferry [\d.]+ failed: x is not a function$/);
  assert.equal(lines[1], '  at Java.str src\\java.js:238:21');
  assert.doesNotMatch(lines.join('\n'), /Users/);
});
