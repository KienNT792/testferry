'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { csvRows } = require('../../src/check');
const { servesPath } = require('../../src/java');
const { placeholders, mask } = require('../../src/project');

test('[REQ-09] matches stub paths with the paths of the client', () => {
  const cases = [
    ['/price-api/prices/ABC', '/price-api/prices/{symbol}', true],
    ['/context/price-api/prices/ABC?x=1', '/price-api/prices/{symbol}', true],
    ['/prices', '/prices', true],
    ['/prices/ABC/history', '/prices/{symbol}', false],
    ['/fees/ABC', '/prices/{symbol}', false],
    ['/ABC', '/prices/{symbol}', false],
  ];
  for (const [stub, client, expected] of cases) assert.equal(servesPath(stub, client), expected, stub);
});

test('[REQ-09] reads quoted CSV fields and finds an open quote', () => {
  assert.deepEqual(csvRows('a,"b,""c""\nd",\n1,2,3\n', ','), {
    rows: [
      ['a', 'b,"c"\nd', ''],
      ['1', '2', '3'],
    ],
    open: false,
  });
  assert.equal(csvRows('a,"b\n', ',').open, true);
});

test('[REQ-04] lists the open values of a case file', () => {
  assert.deepEqual(placeholders({ a: '?', b: [{ c: '?' }, 'what?'] }), ['a', 'b[0].c']);
});

test('[REQ-17] masks secrets', () => {
  const secrets = [
    'Bearer abcdefghijklmnop',
    '"password": "hunter22"',
    'apiKey="0123456789"',
    'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.c2lnbmF0dXJl',
  ];
  for (const s of secrets) assert.match(mask(s), /\[MASKED\]/, s);
  assert.equal(mask('"status": "PENDING"'), '"status": "PENDING"');
});
