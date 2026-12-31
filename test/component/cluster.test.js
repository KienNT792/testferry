'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ignored, globs, names } = require('../../src/cluster');

test('[REQ-24] understands ignore files and patterns', () => {
  const cases = [
    ['src/test/a.csv', ['src'], true],
    ['src/test/a.csv', ['*.csv'], true],
    ['src/test/a.csv', ['/test'], false],
    ['src/test/a.csv', ['src', '!src/test'], false],
    ['src/test/a.csv', ['# src', ''], false],
    ['stubs/a.json', ['**/*.json'], true],
    ['stubs/a.json', ['stubs/*.xml'], false],
  ];
  for (const [file, list, expected] of cases) assert.equal(ignored(file, list), expected, `${file} ${list}`);
  assert.ok(globs('files/stubs/*.json').test('files/stubs/a.json'));
  assert.ok(!globs('files/*.sql').test('files/stubs/a.json'));
  assert.ok(globs('files/**').test('files/stubs/a.json'));
});

test('[REQ-24] finds a file or its folder in a command', () => {
  const file = 'src/test/resources/data/A.csv';
  for (const line of [
    'COPY src src',
    'COPY ./src/test /x',
    'cp -r src/test/resources/data/* x',
    'helm install a b --set-file d=src/test/resources/data/A.csv',
  ])
    assert.ok(names(line, file), line);
  for (const line of ['COPY pom.xml .', 'cp -r resources x', 'COPY srcs x'])
    assert.ok(!names(line, file), line);
});
