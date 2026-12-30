'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Java } = require('../../src/java');
const { assertions, literal, at, same } = require('../../src/old-tests');
const { javaFolder } = require('../support/workspace');

const found = (t, body) => {
  const java = new Java(javaFolder(t, { 'T.java': `class T { @Test void m() { ${body} } }` }));
  return assertions(java, java.byName.get('T').methods).map((a) =>
    [a.kind, a.path, a.value].filter((x) => x !== undefined),
  );
};

test('[REQ-06] finds every assertion style of the old tests', (t) => {
  const cases = [
    [
      'r.then().statusCode(201).body("a.b", equalTo("X"), "n", is(1.5f));',
      [
        ['code', 201],
        ['field', 'a.b', 'X'],
        ['field', 'n', 1.5],
      ],
    ],
    ['assertEquals(200, r.getStatusCode());', [['code', 200]]],
    ['assertEquals("NEW", r.jsonPath().getString("status"));', [['field', 'status', 'NEW']]],
    ['assertThat(r.path("ok")).isEqualTo(true);', [['field', 'ok', true]]],
    ['r.then().body("id", notNullValue());', [['other', 'id']]],
    ['assertTrue(list.size() > 1);', [['other']]],
    ['verify(200, "{}");', [['code', 200], ['other']]],
    ['// assertEquals(1, 2);\n String s = "assertTrue(x)";', []],
  ];
  for (const [body, expected] of cases) assert.deepEqual(found(t, body), expected, body);
});

test('[REQ-06] reads literals and values inside a body', () => {
  assert.equal(literal('equalTo("a\\"b")'), 'a"b');
  assert.equal(literal('nullValue()'), null);
  assert.equal(literal('someVariable'), undefined);
  const body = { items: [{ n: 1 }, { n: 2 }], x: null };
  assert.equal(at(body, 'items[1].n'), 2);
  assert.equal(at(body, 'items.size()'), 2);
  assert.equal(at(body, 'x.y'), undefined);
  assert.ok(same(0.1 + 0.2, 0.3));
  assert.ok(!same('1', 1));
});
