'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { project, filled, readJson, readText, writeText } = require('../support/workspace');

test('[REQ-22] lists the API with its tests', (t) => {
  const w = filled(t);
  const r = w.run('explore');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /3 endpoints: 1 with a case, 1 with only an old test, 1 without a test, 0 left out/);
  const text = readText(w.data('apis.md'));
  assert.match(
    text,
    /\| POST \/api\/v1\/orders \| OrderController#create \| .*OrderController\.java:11 \| OrderRequest \| OrderDto \| 2 \| OrderCreate \| filled \|/,
  );
  assert.match(text, /\| PUT \/api\/v1\/orders\/\{orderId\}\/cancel \|.*\| no test \|/);
  assert.match(text, /- PriceListener#onPriceChanged/);
});

test('[REQ-22] [REQ-13] closes holes in the list before other work', (t) => {
  const w = project(t);
  writeText(
    w.service('ExportRoutes.java'),
    `class ExportRoutes {
      @Bean RouterFunction<ServerResponse> routes() { return route(GET("/api/v1/export"), this::export).andRoute(GET("/ping"), this::ping); }
      Mono<ServerResponse> export(ServerRequest r) { return null; }
      Mono<ServerResponse> ping(ServerRequest r) { return null; }
    }`,
  );
  writeText(
    w.path('orders-service/src/main/resources/application.properties'),
    'server.servlet.context-path=/shop\n',
  );
  assert.match(w.run('plan').out, /WARN +2 places may hide more endpoints/);
  assert.match(w.run('next').out, /NEXT agent: list the whole API of the service/);
  const first = w.run('explore');
  assert.equal(first.code, 1);
  assert.match(first.out, /Context path: \/shop\n/);
  assert.match(
    first.out,
    /OPEN 2 places[\s\S]*GET \/api\/v1\/export \| .*ExportRoutes\.java:2 \| declared in a RouterFunction/,
  );
  assert.match(w.run('next').out, /NEXT agent: check 2 places that may hide an endpoint/);

  w.edit('config.json', (c) => {
    c.extraEndpoints = [{ method: 'GET', path: '/api/v1/export', handler: 'ExportRoutes#export' }];
  });
  w.edit('approvals.json', (a) => {
    a.ignored = { 'GET /ping': 'monitoring', 'PUT /api/v1/orders/{orderId}/cancel': 'replaced soon' };
  });
  const done = w.run('explore');
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /4 endpoints: .* 1 left out/);
  assert.match(w.run('next').out, /NEXT agent: start GET/);
  assert.match(
    w.run('prep', 'PUT /api/v1/orders/{orderId}/cancel').out,
    /is left out in approvals\.json: replaced soon/,
  );
  assert.equal(w.run('prep', 'GET /api/v1/export').code, 0);
  assert.match(readText(w.data('work/ExportRoutesExport.md')), /Context path of the service: \/shop/);

  w.run('report');
  const report = readText(w.data('report.md'));
  assert.match(report, /\| Endpoints with cases \| 1 of 3 \(33%\) \|/);
  assert.match(report, /\| Endpoints left out with a reason \| 1 \|/);
  assert.match(report, /- PUT \/api\/v1\/orders\/\{orderId\}\/cancel is left out: replaced soon/);
});

test('[REQ-22] compares with an OpenAPI file', (t) => {
  const w = project(t);
  const spec = {
    openapi: '3.0.1',
    paths: { '/api/v1/orders': { post: {} }, '/api/v1/orders/bulk': { post: {} } },
  };
  writeText(w.path('api-docs.json'), JSON.stringify(spec));
  const r = w.run('explore', '--openapi', 'api-docs.json');
  assert.equal(r.code, 1);
  assert.match(r.out, /POST \/api\/v1\/orders\/bulk \| {2}\| only in api-docs\.json, no code found/);
  assert.deepEqual(readJson(w.data('config.json')).openapi, ['api-docs.json']);
  assert.match(w.run('explore', '--openapi', 'nothing.json').out, /File not found: nothing\.json/);
  writeText(w.path('other.json'), '{}');
  assert.match(w.run('explore', '--openapi', 'other.json').out, /is not an OpenAPI file/);
});
