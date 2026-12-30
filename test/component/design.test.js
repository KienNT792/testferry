'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Java } = require('../../src/java');
const { endpoints } = require('../../src/api');
const { trace } = require('../../src/trace');
const { fieldConditions, design, uncovered } = require('../../src/design');
const { javaFolder } = require('../support/workspace');

const none = { byName: new Map() };
const conditions = (type, ...annotations) =>
  fieldConditions({ type, name: 'x', annotations }, none).map(
    ([technique, value, valid]) => `${technique} ${value} ${valid ? 'valid' : 'invalid'}`,
  );

test('[REQ-05] takes two values for each boundary of a number', () => {
  assert.deepEqual(conditions('int', '@Min(1)', '@Max(value = 5_000)'), [
    'BVA 1 valid',
    'BVA 0 invalid',
    'BVA 5000 valid',
    'BVA 5001 invalid',
  ]);
  assert.deepEqual(conditions('BigDecimal', '@DecimalMin("0.5")'), ['BVA 0.5 valid', 'BVA 0.49 invalid']);
  assert.deepEqual(conditions('BigDecimal', '@DecimalMin(value = "0", inclusive = false)'), [
    'BVA 0 invalid',
    'BVA 0.01 valid',
  ]);
  assert.deepEqual(conditions('Long', '@Positive'), ['BVA 0 invalid', 'BVA 1 valid']);
  assert.deepEqual(conditions('Long', '@PositiveOrZero'), ['BVA -1 invalid', 'BVA 0 valid']);
});

test('[REQ-05] takes two values for each boundary of a length', () => {
  assert.deepEqual(conditions('String', '@Size(min = 2, max = 10)'), [
    'BVA 1 characters invalid',
    'BVA 2 characters valid',
    'BVA 10 characters valid',
    'BVA 11 characters invalid',
  ]);
  assert.deepEqual(conditions('List<String>', '@Size(max = 3)'), [
    'BVA 3 items valid',
    'BVA 4 items invalid',
  ]);
});

test('[REQ-05] makes partitions for required, blank and formatted fields', () => {
  assert.deepEqual(conditions('String', '@NotBlank'), ['EP missing invalid', 'EP only spaces invalid']);
  assert.deepEqual(conditions('List<String>', '@NotEmpty'), ['EP missing invalid', 'EP empty invalid']);
  assert.deepEqual(conditions('String', '@Pattern(regexp = "[A-Z(]+")'), [
    'EP matches the pattern valid',
    'EP breaks the pattern invalid',
  ]);
  assert.deepEqual(conditions('String', '@Email'), ['EP not an e-mail address invalid']);
  assert.deepEqual(conditions('String'), []);
});

const service = (valid) => ({
  'C.java': `@RestController class C { private Client client;
    @PostMapping("/c/{id}") void c(@PathVariable Long id, ${valid} @RequestBody Req r,
        @RequestHeader("X-User") String user, @RequestParam(required = false) String page) {
      if (r == null) throw new Bad(); if (id < 0) throw new Bad(); client.call(); }
  }`,
  'Client.java': '@FeignClient(name = "x") interface Client { @GetMapping("/x") void call(); }',
  'Bad.java': 'class Bad extends RuntimeException { }',
  'Req.java':
    'class Req { @NotNull private Side side; @Valid private List<Line> lines; private Line unchecked; }',
  'Line.java': 'class Line { @Min(1) private int n; }',
  'Side.java': 'enum Side { BUY, SELL }',
});
const designOf = (t, valid) => {
  const java = new Java(javaFolder(t, service(valid)));
  const e = endpoints(java)[0];
  return design(java, e, trace(java, e.method));
};

test('[REQ-05] combines parameters, nested fields, branches and failing services', (t) => {
  const { conditions: list, warnings } = designOf(t, '@Valid');
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    list.map((c) => c.id),
    [
      'EP:id:existing',
      'EP:id:not existing',
      'EP:id:not a Long',
      'EP:side:missing',
      'EP:side:BUY',
      'EP:side:SELL',
      'EP:side:unknown value',
      'BVA:lines[].n:1',
      'BVA:lines[].n:0',
      'EP:body:not valid JSON',
      'EP:X-User:missing',
      'BR:C#c:Bad',
      'BR:C#c:Bad#2',
      'EG:Client#call:the called service fails or times out',
    ],
  );
});

test('[REQ-05] warns when validation rules are not active', (t) => {
  const { conditions: list, warnings } = designOf(t, '');
  assert.match(warnings[0], /no @Valid/);
  const ids = list.map((c) => c.id);
  assert.ok(!ids.includes('EP:side:missing'));
  assert.ok(ids.includes('EP:side:unknown value'));
});

test('[REQ-05] reports conditions without a case and without a reason', () => {
  const list = ['a', 'b', 'c'].map((id) => ({ id }));
  const spec = { cases: [{ covers: ['a'] }, {}], skipped: { b: 'unit test', c: '' } };
  assert.deepEqual(uncovered(list, spec), [{ id: 'c' }]);
});
