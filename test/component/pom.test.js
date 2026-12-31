'use strict';
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, insert } = require('../../src/pom');
const { Maven } = require('../../src/maven');
const { javaFolder } = require('../support/workspace');

const DEPENDENCY = '<dependency>\n  <artifactId>x</artifactId>\n</dependency>';
const dep = (g, a, v, more = '') =>
  `<dependency><groupId>${g}</groupId><artifactId>${a}</artifactId>${v ? `<version>${v}</version>` : ''}${more}</dependency>`;

test('[REQ-30] adds an element and leaves the rest of pom.xml as it is', () => {
  const before = `<?xml version="1.0"?>
<!-- <dependencies> of the team -->
<project xmlns="a>b">
    <artifactId>t</artifactId>
    <dependencies>
        <!-- keep </dependencies> -->
        <dependency>
            <artifactId>old</artifactId>
        </dependency>
    </dependencies>
</project>
`;
  const after = insert(before, ['dependencies'], DEPENDENCY);
  const added = `        <dependency>\n          <artifactId>x</artifactId>\n        </dependency>\n`;
  assert.equal(after.replace(added, ''), before);
  assert.ok(after.indexOf('old') < after.indexOf('<artifactId>x'));
});

test('[REQ-30] creates missing and empty sections', () => {
  const plugin = '<plugin>\n  <artifactId>p</artifactId>\n</plugin>';
  for (const inside of [
    '',
    '  <build/>\n',
    '  <build>\n    <plugins/>\n  </build>\n',
    '  <build></build>\n',
  ]) {
    const after = insert(
      `<project>\n  <artifactId>t</artifactId>\n${inside}</project>\n`,
      ['build', 'plugins'],
      plugin,
    );
    const root = parse(after);
    assert.ok(root, after);
    const build = root.kids[0].kids.filter((k) => k.name === 'build');
    assert.equal(build.length, 1, after);
    assert.deepEqual(
      build[0].kids.map((k) => [k.name, k.kids.map((x) => x.name)]),
      [['plugins', ['plugin']]],
      after,
    );
  }
  assert.equal(parse('<a><b></a>'), null);
});

test('[REQ-30] finds libraries that come from a parent, a BOM or another library', (t) => {
  const m2 = (g, a, v) => `m2/${g.replace(/\./g, '/')}/${a}/${v}/${a}-${v}`;
  const dir = javaFolder(t, {
    'repo/pom.xml': `<project><parent><groupId>c</groupId><artifactId>parent</artifactId><version>1</version></parent>
      <artifactId>t</artifactId><properties><v>2</v></properties>
      <dependencies>${dep('c', 'managed')}${dep('c', 'library', '${v}')}${dep('c', 'unknown', '${nowhere}')}</dependencies></project>`,
    [`${m2('c', 'parent', '1')}.pom`]: `<project><groupId>c</groupId><artifactId>parent</artifactId><version>1</version>
      <dependencyManagement><dependencies>${dep('c', 'managed', '7')}${dep('c', 'bom', '3', '<type>pom</type><scope>import</scope>')}</dependencies></dependencyManagement></project>`,
    [`${m2('c', 'bom', '3')}.pom`]: `<project><groupId>c</groupId><artifactId>bom</artifactId><version>3</version>
      <dependencyManagement><dependencies>${dep('d', 'deep', '9')}</dependencies></dependencyManagement></project>`,
    [`${m2('c', 'library', '2')}.pom`]: `<project><groupId>c</groupId><artifactId>library</artifactId><version>2</version>
      <dependencies>${dep('d', 'deep', '1')}${dep('d', 'tests', '1', '<scope>test</scope>')}${dep('d', 'maybe', '1', '<optional>true</optional>')}</dependencies></project>`,
    [`${m2('c', 'library', '2')}.jar`]: '',
    [`${m2('c', 'library', '10.1')}.jar`]: '',
    [`${m2('c', 'library', '11.0-beta1')}.jar`]: '',
    [`${m2('c', 'library', '12')}.pom`]: '',
  });
  const maven = new Maven(path.join(dir, 'repo'));
  maven.roots = [path.join(dir, 'm2')];
  assert.deepEqual(
    [...maven.classpath()],
    [
      ['c:managed', { version: '7', from: '' }],
      ['c:library', { version: '2', from: '' }],
      ['c:unknown', { version: '${nowhere}', from: '' }],
      ['d:deep', { version: '9', from: 'c:library' }],
    ],
  );
  // The newest finished version whose jar is there.
  assert.equal(maven.downloaded('c', 'library'), '10.1');
  assert.equal(maven.downloaded('c', 'nothing'), '');
});
