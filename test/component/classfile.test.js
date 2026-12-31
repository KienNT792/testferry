'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { readClass, listing } = require('../../src/classfile');
const { open, names } = require('../../src/unzip');
const { flat } = require('../../src/library');

const jar = path.join(__dirname, '../support/library/automation-3.0.jar');
const load = (name) =>
  readClass(
    open(fs.readFileSync(jar))
      .entries.find((e) => e.name === `com/example/automation/${name}.class`)
      .read(),
  );

test('[REQ-29] lists the classes of a jar without reading all of it', () => {
  assert.deepEqual(
    names(jar),
    open(fs.readFileSync(jar))
      .entries.map((e) => e.name)
      .concat(names(jar).filter((n) => n.endsWith('/')))
      .sort((a, b) => names(jar).indexOf(a) - names(jar).indexOf(b)),
  );
  assert.deepEqual(names(path.join(__dirname, 'classfile.test.js')), []);
});

test('[REQ-29] reads texts, fields and joined texts from compiled classes', () => {
  const e = load('Endpoints');
  assert.deepEqual(
    e.fields.get('CREATE').map((x) => x.value),
    ['CREATE', '/api/v1/orders'],
  );
  const q = load('GetOrderQst');
  assert.equal(q.parent, 'com.example.core.BaseQst');
  // javac 11 joins texts with one constant that has a mark for each value.
  assert.deepEqual(
    q.methods
      .find((m) => m.name === 'url')
      .steps.filter((s) => s.op === 'text')
      .map((s) => s.value),
    ['http://localhost:8080/api/v1/orders/{x}'],
  );
  assert.match(
    listing(load('OrderMatcher')),
    /class com\.example\.automation\.OrderMatcher extends TypeSafeMatcher\n[\s\S]*"ABC"/,
  );
  assert.throws(() => readClass(Buffer.from('no class file at all')), /not a class/);
});

test('[REQ-29] reads nested settings', () => {
  assert.deepEqual(
    flat(
      'serenity.conf',
      '# note\nenvironments {\n  default {\n    base.url = "http://x/api"\n  }\n}\napi: "/v1"\n',
    ),
    [
      ['environments.default.base.url', 'http://x/api'],
      ['api', '/v1'],
    ],
  );
  assert.deepEqual(flat('a.properties', 'a.b=/x\n'), [['a.b', '/x']]);
});
