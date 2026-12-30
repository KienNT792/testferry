'use strict';
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Java } = require('../../src/java');
const { inventory, operations, outside } = require('../../src/api');
const { javaFolder } = require('../support/workspace');

const api = (t, files, options) => {
  const dir = javaFolder(t, files);
  const list = (options && options.openapi) || [];
  return inventory(new Java(dir), {
    rel: (f) => path.basename(f),
    ...options,
    openapi: list.map((f) => path.join(dir, f)),
  });
};
const keys = (r) => r.all.map((e) => e.key);
const open = (r) => r.open.map((o) => o.key);

test('[REQ-22] finds every way to declare a Spring endpoint', (t) => {
  const r = api(t, {
    'A.java': `@RestController @RequestMapping({"/a", "/old"}) class AController extends Base implements Contract {
      @GetMapping({"/x", "/y"}) void several() { }
      @RequestMapping(value = "/verbs", method = {RequestMethod.PUT, RequestMethod.POST}) void verbs() { }
      @GetMapping("\${api.path}/p") void setting() { }
      @GetMapping("\${api.none:/fallback}") void fallback() { }
      public void fromContract() { }
    }`,
    'Base.java': 'abstract class Base { @DeleteMapping("/base") void base() { } }',
    'Contract.java': 'interface Contract extends Parent { }',
    'Parent.java': 'interface Parent { @GetMapping("/contract") void fromContract(); }',
    'Own.java': '@RestController @interface OwnController { }',
    'B.java': '@OwnController class B { @RequestMapping("/any") void any() { } }',
    'Client.java': '@FeignClient(name = "other") interface Client { @GetMapping("/not-ours") void call(); }',
    'application.yml': 'api:\n  path: /v1\n',
    'application-dev.yml': 'api:\n  path: /dev\n',
  });
  assert.deepEqual(open(r), []);
  const both = (verb, p) => [`${verb} /a${p}`, `${verb} /old${p}`];
  assert.deepEqual(
    new Set(keys(r)),
    new Set([
      ...both('GET', '/x'),
      ...both('GET', '/y'),
      ...both('PUT', '/verbs'),
      ...both('POST', '/verbs'),
      ...both('GET', '/v1/p'),
      ...both('GET', '/fallback'),
      ...both('GET', '/contract'),
      ...both('DELETE', '/base'),
      'GET /any',
    ]),
  );
  assert.equal(r.all.find((e) => e.path === '/any').anyVerb, true);
});

const HIDDEN = {
  'AController.java': `@RestController class AController {
    @GetMapping(External.PATH) void external() { } @GetMapping("/a") void a() { } }`,
  'Twin.java': '@RestController class TwinController { @GetMapping("/a") void twin() { } }',
  'Unknown.java': '@CompanyController class Unknown { @GetMapping("/unknown") void unknown() { } }',
  'Pets.java':
    '@RestController class PetController implements PetsApi { @Override public void listPets() { } }',
  'Routes.java': `class Routes { @Bean RouterFunction<ServerResponse> r(H h) { return route(GET("/fn"), h::list); } }`,
  'H.java': 'class H { Mono<ServerResponse> list(ServerRequest q) { return null; } }',
  'Jax.java': '@Path("/jax") class Jax { @POST @Path("/x") public void x() { } }',
};

test('[REQ-22] names every place that it cannot read', (t) => {
  const r = api(t, HIDDEN);
  assert.deepEqual(keys(r), ['GET /a']);
  assert.deepEqual(
    new Set(open(r)),
    new Set([
      'GET /{?} AController#external',
      'GET /a TwinController#twin',
      'GET /unknown',
      'PetController PetsApi',
      'GET /fn',
      'POST /jax/x',
    ]),
  );
  assert.match(r.open.find((o) => o.key === 'GET /fn').at, /^Routes\.java:1$/);
});

test('[REQ-22] closes a place by hand, by contract or with a reason', (t) => {
  const contract =
    'openapi: 3.0.1\npaths:\n  /pets:\n    get:\n      operationId: listPets\n  /pets/{id}:\n    delete:\n      operationId: gone\n';
  const r = api(
    t,
    { ...HIDDEN, 'contract.yaml': contract },
    {
      openapi: ['contract.yaml'],
      extra: [
        { method: 'get', path: '/fn', handler: 'H#list' },
        { method: 'GET', path: '/unknown', handler: 'Unknown#unknown' },
        { method: 'POST', path: '/jax/x', handler: 'Jax#x' },
      ],
      ignored: {
        'GET /{?} AController#external': 'old',
        'GET /a TwinController#twin': 'demo',
        'GET /a': 'ping',
        x: 'y',
      },
    },
  );
  assert.deepEqual(
    new Set(keys(r)),
    new Set(['GET /a', 'GET /fn', 'GET /unknown', 'POST /jax/x', 'GET /pets']),
  );
  assert.deepEqual(open(r), ['DELETE /pets/{id}']);
  assert.deepEqual(r.unused, ['x']);
  assert.equal(r.all.find((e) => e.key === 'GET /a').ignored, 'ping');
  assert.equal(r.all.find((e) => e.key === 'GET /pets').owner.name, 'PetController');
  const wrong = api(t, HIDDEN, { extra: [{ method: 'GET', path: '/fn', handler: 'H#nothing' }] });
  assert.match(wrong.problems[0], /needs a method, a path, and a handler/);
});

test('[REQ-22] reads OpenAPI files in JSON and YAML and ignores other files', () => {
  const json = { openapi: '3.0.0', paths: { '/a': { get: { operationId: 'a' }, parameters: [], post: {} } } };
  assert.deepEqual(operations(JSON.stringify(json)), [
    { verb: 'GET', path: '/a', id: 'a' },
    { verb: 'POST', path: '/a', id: '' },
  ]);
  const yaml = `swagger: "2.0"
paths:
  "/a/{id}":
    parameters: []
    put:
      responses:
        "200":
          content: { }
          links:
            get:
              operationId: notThis
      operationId: change
definitions:
  /b:
    get: {}
`;
  assert.deepEqual(
    operations(yaml).map((o) => `${o.verb} ${o.path}`),
    ['PUT /a/{id}'],
  );
  assert.equal(operations('{"a": 1}'), null);
  assert.equal(operations('server:\n  port: 80\n'), null);
  assert.equal(operations('{broken'), null);
});

test('[REQ-22] counts a contract inside the service only when it describes this service', (t) => {
  const contract = (p) => `openapi: 3.0.1\npaths:\n  ${p}:\n    get: {}\n  /more:\n    get: {}\n`;
  const code = { 'A.java': '@RestController class AController { @GetMapping("/a") void a() { } }' };
  assert.deepEqual(open(api(t, { ...code, 'own.yaml': contract('/a') })), ['GET /more']);
  assert.deepEqual(open(api(t, { ...code, 'partner.yaml': contract('/partner') })), []);
});

test('[REQ-22] finds paths of tests that belong to no endpoint', () => {
  const list = [{ path: '/orders/{id}' }];
  assert.deepEqual(outside(['/api/orders/5', '/fees/5', '/x'], list), ['/fees/5']);
});
