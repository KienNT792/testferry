'use strict';
const { spawnSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { unzip, crc32 } = require('../../src/unzip');
const { older } = require('../../src/update');
const { zip } = require('../support/zip');
const { HOME } = require('../support/workspace');

test('[REQ-27] offers a ZIP file without tests and without archives inside', () => {
  const r = spawnSync(
    'git',
    ['-C', HOME, 'archive', '--worktree-attributes', '--format=zip', '--prefix=testferry-main/', 'HEAD'],
    { maxBuffer: 1 << 26 },
  );
  assert.equal(r.status, 0, String(r.stderr));
  const names = unzip(r.stdout).files.map(([f]) => f);
  assert.ok(names.includes('testferry-main/bin/testferry.js'));
  assert.ok(names.some((f) => f.includes('/examples/') && f.includes('/src/test/')));
  assert.deepEqual(
    names.filter((f) => /^testferry-main\/test\/|\.(jar|class|zip|exe|dll)$/i.test(f)),
    [],
  );
});

test('[REQ-27] reads a ZIP file with its comment', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  const files = { 'top/': '', 'top/a.txt': 'text '.repeat(1000), 'top/sub/ä.txt': 'ä' };
  for (const store of [true, false]) {
    const r = unzip(zip(files, { comment: 'a note', store }));
    assert.equal(r.comment, 'a note');
    assert.deepEqual(
      r.files.map(([f, b]) => [f, b.toString()]),
      Object.entries(files).slice(1),
    );
  }
});

test('[REQ-27] refuses damaged and unsafe ZIP files', () => {
  const good = zip({ 'a.txt': 'some text' }, { store: true });
  const flipped = Buffer.from(good);
  flipped[good.indexOf('some text')] ^= 1;
  const cases = [
    [Buffer.from('<html>login</html>, not a zip file'), /not a complete ZIP/],
    [good.subarray(0, 40), /not a complete ZIP/],
    [flipped, /damaged at a\.txt/],
    [zip({ '../a.txt': 'x' }), /unsafe path/],
    [zip({ 'a/../../b.txt': 'x' }), /unsafe path/],
    [zip({ '/etc/a': 'x' }), /unsafe path/],
    [zip({ 'C:\\a': 'x' }), /unsafe path/],
    [zip({ 'a.txt': 'x' }, { flags: 1 }), /cannot read/],
  ];
  for (const [data, message] of cases) assert.throws(() => unzip(data), message);
});

test('[REQ-27] knows which version is older', () => {
  for (const [a, b, expected] of [
    ['0.7.4', '0.8.0', true],
    ['0.9.0', '0.10.0', true],
    ['1.0.0', '0.9.9', false],
    ['0.8.0', '0.8.0', false],
  ])
    assert.equal(older(a, b), expected, `${a} ${b}`);
});
