'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { project, readJson, readText, writeJson } = require('../support/workspace');

test('[REQ-02] plans all endpoints with their missing objects', (t) => {
  const w = project(t);
  const { code, out } = w.run('plan');
  assert.equal(code, 0, out);
  assert.match(out, /3 endpoints: 3 new\. 1 without an old test\./);
  assert.match(out, /Missing in init \(endpoints\): FEE_RULE \(1\), PKG_FEE\.CALC_FEE \(1\)/);
  assert.match(out, /Not covered: 1 message listeners \(PriceListener#onPriceChanged\)/);
  assert.match(readText(w.data('work/plan.md')), /PUT \/api\/v1\/orders\/\{orderId\}\/cancel/);
});

test('[REQ-04] writes a packet with everything the agent needs', (t) => {
  const w = project(t);
  const prep = w.run('prep', 'POST /api/v1/orders');
  assert.equal(prep.code, 0, prep.out);
  const text = readText(w.data('work/OrderCreate.md'));
  for (const part of [
    '| table | FEE_RULE | MISSING, in DB repo | via PKG_FEE.CALC_FEE |',
    '| table | CUSTOMER_ORDER | IN INIT | the service writes rows here: they need cleanup |',
    '| downstream | GET /price-api/prices/{symbol} |  | PriceClient#getPrice |',
    '| messaging | Kafka topic ${topics.order-created}, sent in OrderServiceImpl#create |',
    '| cache | Redis in OrderServiceImpl#create |',
    '- OrderRequest: accountId Long @NotNull, symbol String @NotBlank @Size(max = 10), quantity int @Min(1) @Max(5000), order_side Side',
    '- Side: one of BUY, SELL',
    '- BVA:quantity:5001 (invalid)',
    '- BR:OrderServiceImpl#create:LimitExceededException (invalid, UNPROCESSABLE_ENTITY',
    '- A4 [NOTE NEEDED] assertTrue(response.path("id") != null, "the order needs an id")',
    'Files named in the old tests: legacy/create-order.json',
  ])
    assert.ok(text.includes(part), part);
  const spec = readJson(w.data('cases/OrderCreate.json'));
  assert.deepEqual(
    spec.cases.map((c) => [c.id, c.name, c.expected.from, c.expected.code]),
    [
      ['100001', 'createOrder', 'old test', 201],
      ['100002', 'createOrderWithoutSymbol', 'old test', 400],
    ],
  );
  assert.deepEqual(spec.cases[0].expected.fields, { status: 'PENDING', fee: 1.5 });
  assert.deepEqual(spec.cases[0].stubs[0].body, { price: '?', currency: '?' });
  assert.deepEqual(
    spec.cases[0].seed.map((s) => s.table),
    ['ACCOUNT', 'FEE_RULE'],
  );
});

test('[REQ-04] writes a case with the JSON shapes when there is no old test', (t) => {
  const w = project(t);
  const r = w.run('prep', 'PUT /api/v1/orders/{id}/cancel', '--name', 'Cancel');
  assert.match(r.out, /0 old tests, 0 assertions/);
  const spec = readJson(w.data('cases/Cancel.json'));
  assert.equal(spec.cases[0].request.path, '?');
  assert.equal(spec.cases[0].expected.from, '?');
  assert.equal(spec.cases[0].expected.body, '');
  assert.match(readText(w.data('work/Cancel.md')), /IN INIT, FAKE\? uses no table/);
});

test('[REQ-04] keeps a case file that exists', (t) => {
  const w = project(t);
  w.run('prep', 'GET /api/v1/orders/{id}');
  w.edit('cases/OrderGet.json', (s) => {
    s.cases[0].request.path = '/api/v1/orders/5';
  });
  const before = readText(w.data('cases/OrderGet.json'));
  assert.match(w.run('prep', 'GET /api/v1/orders/{id}').out, /Case file kept/);
  assert.equal(readText(w.data('cases/OrderGet.json')), before);
  assert.match(w.run('prep', 'POST /api/v1/orders', '--name', 'OrderGet').out, /Choose another --name/);
});

test('[REQ-18] explains an endpoint that does not exist', (t) => {
  const w = project(t);
  const r = w.run('prep', 'POST /nothing/orders');
  assert.equal(r.code, 2);
  assert.match(r.out, /Endpoint not found: POST \/nothing\/orders\. Close: POST \/api\/v1\/orders/);
  assert.match(w.run('prep').out, /Usage: testferry prep/);
  assert.match(w.run('prep', 'GET /api/v1/orders/{id}', '--name', '../x').out, /valid Java name/);
});

test('[REQ-03] shows, compares and copies schema objects', (t) => {
  const w = project(t);
  const init = w.tests('docker/init.sql');
  const before = readText(init);
  assert.match(w.run('schema', 'show', 'ACCOUNT').out, /CREATE TABLE ACCOUNT/);
  assert.match(w.run('schema', 'show', 'PKG_FEE.CALC_FEE', '--db').out, /RETURN ROUND/);
  assert.match(w.run('schema', 'audit').out, /Routines and views: 1 FAKE\?/);
  assert.match(readText(w.data('work/schema-audit.md')), /PRC_CANCEL_ORDER/);

  const dry = w.run('schema', 'add', 'FEE_RULE,PKG_FEE.CALC_FEE');
  assert.match(dry.out, /Nothing written/);
  assert.equal(readText(init), before);
  const real = w.run('schema', 'add', 'FEE_RULE,PKG_FEE.CALC_FEE', '--write');
  assert.match(real.out, /TABLE FEE_RULE, PACKAGE PKG_FEE, PACKAGE BODY PKG_FEE/);
  assert.ok(readText(init).startsWith(before));
  assert.match(w.run('schema', 'add', 'FEE_RULE', '--write').out, /already in the init schema/);
  assert.equal(w.run('schema', 'add', 'NOTHING').code, 2);
});

test('[REQ-14] finds new, unfinished, changed and removed endpoints', (t) => {
  const w = project(t);
  assert.match(w.run('changes').out, /First run: 3 endpoints/);
  assert.match(w.run('changes').out, /No changes/);
  const get = '    @GetMapping("/{orderId}")';
  w.replace(
    w.service('OrderController.java'),
    get,
    `    @PostMapping("/bulk")
    public List<OrderDto> bulk(@RequestBody OrderRequest request) {
        return null;
    }

    @PostMapping("/draft")
    public void draft() {
        throw new UnsupportedOperationException();
    }

${get}`,
  );
  const found = w.run('changes', '--check');
  assert.equal(found.code, 1);
  assert.match(found.out, /NEW +POST \/api\/v1\/orders\/bulk\n/);
  assert.match(found.out, /NOT READY POST \/api\/v1\/orders\/draft: open code/);
  assert.match(
    w.run('next').out,
    /NEXT agent: write the test of the new endpoint POST .*bulk[\s\S]*guide new/,
  );

  assert.match(w.run('prep', 'POST /api/v1/orders/bulk').out, /Case file created/);
  assert.match(readText(w.data('work/OrderBulk.md')), /WARNING request has validation rules but no @Valid/);
  const shape = readJson(w.data('cases/OrderBulk.json')).cases[0].expected.body;
  assert.deepEqual(shape, [{ id: '?', status: '?', fee: '?' }]);

  w.replace(w.service('OrderRequest.java'), '@Min(1)', '@Min(5)');
  assert.match(w.run('changes').out, /CHANGED +POST .*bulk \(OrderBulk\): type OrderRequest changed/);
  w.run('prep', 'POST /api/v1/orders/bulk');
  assert.match(
    readText(w.data('work/OrderBulk.md')),
    /## Changed since the last prep\n\n- type OrderRequest changed/,
  );
  assert.doesNotMatch(w.run('changes').out, /CHANGED/);
  w.replace(w.service('OrderController.java'), '"/bulk"', '"/many"');
  assert.match(w.run('changes').out, /REMOVED +POST .*bulk/);
});

test('[REQ-15] [REQ-12] prints masked queries only for approved tables', (t) => {
  const w = project(t);
  w.run('prep', 'GET /api/v1/orders/{id}');
  const query = (...where) => w.run('dbquery', 'OrderGet', ...where);
  assert.match(query().out, /CUSTOMER_ORDER \(key ID\)/);
  const refused = query('--where', 'CUSTOMER_ORDER: ID = 5');
  assert.equal(refused.code, 1);
  assert.match(
    refused.out,
    /not approved[\s\S]*- ACCOUNT\n {2}masked: OWNER_NAME, PHONE_NUMBER\n {2}plain: {2}ID, TIER/,
  );
  assert.doesNotMatch(refused.out, /SELECT/);

  writeJson(w.data('approvals.json'), { templates: true, dbTables: ['*'] });
  w.edit('config.json', (c) => {
    c.sensitiveColumns = ['^FEE$'];
    c.dbSchema = 'APP';
  });
  const { code, out } = query('--where', "CUSTOMER_ORDER: ID = 5 AND STATUS = 'A;B'");
  assert.equal(code, 0, out);
  assert.match(out, /SUBSTR\('T' \|\| ORA_HASH\(OWNER_NAME\), 1, 11\) END AS OWNER_NAME/);
  assert.match(out, /MOD\(ORA_HASH\(FEE\), 1000000000\)/);
  assert.match(
    out,
    /FROM APP\.ACCOUNT\nWHERE ID IN \(SELECT ACCOUNT_ID FROM APP\.CUSTOMER_ORDER WHERE ID = 5 AND STATUS = 'A;B'\)\n {2}AND ROWNUM <= 5;/,
  );
  assert.equal(query('--where', 'NOTHING: ID = 1').code, 2);
});
