'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { called, isConfirmed, seal, slashes, oldPair, testPaths } = require('../../src/pairs');
const { words } = require('../../src/repos');
const { javaFolder } = require('../support/workspace');

test('[REQ-21] recognises endpoints in the paths that tests use', () => {
  const endpoints = ['/api/v1/orders', '/api/v1/orders/{id}', '/{any}'];
  const cases = [
    [['/api/v1/orders/5'], ['/api/v1/orders/{id}']],
    [['/gateway/api/v1/orders'], ['/api/v1/orders']],
    // The base path is set in another place.
    [['/orders/5'], ['/api/v1/orders/{id}']],
    [['/v1/orders'], ['/api/v1/orders']],
    [['/invoices/5', '/orders'], []],
  ];
  for (const [paths, expected] of cases) assert.deepEqual(called(paths, endpoints), expected, paths[0]);
});

test('[REQ-21] collects paths from calls, constants and data files', (t) => {
  const dir = javaFolder(t, {
    'Base.java':
      'class Base { static final String ROOT = "/api"; static final String CARTS = ROOT + "/carts"; }',
    'T.java': 'class T { @Test void a() { given().post(Base.CARTS + "/" + id + "/items"); } }',
    'urls.properties': 'url=http://localhost:8080/api/stock\n',
    'data.csv': 'id,path\n1,/api/fees/7\n',
  });
  const paths = testPaths(dir);
  for (const p of ['/api/carts', '/api/carts/{x}/items', '/api/stock', '/api/fees/7'])
    assert.ok(paths.includes(p), `${p} in ${paths}`);
});

test('[REQ-21] binds a confirmation to the exact folders', () => {
  const pair = { service: 'a', testRepo: 'b', db: '' };
  assert.equal(isConfirmed(pair), false);
  pair.confirmed = seal(pair);
  assert.equal(isConfirmed(pair), true);
  for (const change of [{ service: 'x' }, { testRepo: 'x' }, { db: 'x' }])
    assert.equal(isConfirmed({ ...pair, ...change }), false);
  assert.equal(isConfirmed({ ...pair, confirmed: true }), false);
});

test('[REQ-21] accepts Windows paths and the configuration of version 0.4', () => {
  assert.equal(slashes(' project\\shop\\orders '), 'project/shop/orders');
  assert.deepEqual(oldPair({ service: 'a', testRepo: 'b', db: '?' }), {
    service: 'a',
    testRepo: 'b',
    db: '',
    confirmed: '',
  });
  assert.equal(oldPair({ tests: 'src/test/java' }), null);
});

test('[REQ-21] compares names without the words that every repository has', () => {
  assert.deepEqual(words('orders-component-test'), ['orders']);
  assert.deepEqual(words('OrderPaymentService'), ['order', 'payment']);
  assert.deepEqual(words('QE_shop'), ['shop']);
  assert.deepEqual(words('service'), []);
});
