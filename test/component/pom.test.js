'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, changes, apply } = require('../../src/pom');

const pom = (inner) =>
  `<?xml version="1.0"?>\n<!-- <dependencies> -->\n<project xmlns="x">\n${inner}</project>\n`;
const dependency = (id, version, indent = '    ') =>
  `${indent}<dependency>\n${indent}  <groupId>g</groupId>\n${indent}  <artifactId>${id}</artifactId>\n${indent}  <version>${version}</version>\n${indent}</dependency>\n`;
const list = (...d) => `  <dependencies>\n${d.join('')}  </dependencies>\n`;
const kinds = (c) => c.map((x) => [x.kind, x.what, x.key]);

test('[REQ-30] tells who changed what in pom.xml', () => {
  const base = pom(list(dependency('a', 1), dependency('b', 1), dependency('gone', 1), dependency('c', 1)));
  const reference = pom(
    list(
      dependency('a', 2),
      dependency('b', 2),
      dependency('gone', 1),
      dependency('c', 1),
      dependency('new', 1),
    ),
  );
  const here = pom(list(dependency('a', 1), dependency('b', 3), dependency('c', 9)));
  assert.deepEqual(kinds(changes(here, reference, base)), [
    ['change', 'dependency', 'g:a'],
    ['differ', 'dependency', 'g:b'],
    ['add', 'dependency', 'g:new'],
  ]);
  // Without a common past, a different version is a question for a person.
  assert.deepEqual(
    kinds(changes(here, reference, '')).map((k) => k[0]),
    ['differ', 'differ', 'add', 'differ', 'add'],
  );
});

test('[REQ-30] changes only the places that it has to', () => {
  const here = pom(`  <properties>\n    <x>1</x>\n  </properties>\n  <build/>\n${list(dependency('a', 1))}`);
  const reference = pom(
    `\t<properties><x>1</x><y>2</y></properties>\n\t<build>\n\t\t<plugins>\n\t\t\t<plugin>\n\t\t\t\t<artifactId>p</artifactId>\n\t\t\t</plugin>\n\t\t</plugins>\n\t</build>\n${list(dependency('a', 1), dependency('b', 1, '        '))}\t<profiles>\n\t\t<profile>\n\t\t\t<id>ct</id>\n\t\t</profile>\n\t</profiles>\n`,
  );
  const out = apply(here, changes(here, reference, ''));
  assert.ok(parse(out));
  assert.match(
    out,
    /^<\?xml version="1\.0"\?>\n<!-- <dependencies> -->\n<project xmlns="x">\n {2}<properties>\n {4}<x>1<\/x>\n {4}<y>2<\/y>\n {2}<\/properties>\n/,
  );
  assert.match(
    out,
    /\n {2}<build>\n {4}<plugins>\n {6}<plugin>\n[ \t]+<artifactId>p<\/artifactId>\n {6}<\/plugin>\n {4}<\/plugins>\n {2}<\/build>\n {2}<dependencies>/,
  );
  assert.ok(out.includes(list(dependency('a', 1), dependency('b', 1))), out);
  assert.match(
    out,
    /\n {2}<profiles>\n {4}<profile>\n[ \t]+<id>ct<\/id>\n {4}<\/profile>\n {2}<\/profiles>\n<\/project>\n$/,
  );
  assert.deepEqual(changes(out, reference, ''), []);
  assert.equal(parse('<a><b></a>'), null);
});
