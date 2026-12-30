'use strict';
const fs = require('fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { repositories, project, readJson, readText, writeJson, writeText } = require('../support/workspace');

// Services and tests in separate folders with several repositories each:
//   project/shop/{orders-service,cart-service}   project/QE_shop/{orders-ct,basket-tests,other-ct}
function grouped(t) {
  const w = repositories(t);
  fs.mkdirSync(w.path('project/shop'), { recursive: true });
  fs.mkdirSync(w.path('project/QE_shop'));
  fs.renameSync(w.path('orders-service'), w.path('project/shop/orders-service'));
  fs.renameSync(w.path('orders-component-test'), w.path('project/QE_shop/orders-ct'));
  const service = (folder, name) => {
    writeText(w.path(folder, 'pom.xml'), '<project/>');
    writeText(
      w.path(folder, `src/main/java/${name}Controller.java`),
      `@RestController @RequestMapping("/${name.toLowerCase()}") class ${name}Controller {
        @GetMapping("/{id}") String get(@PathVariable Long id) { return ""; } }`,
    );
  };
  const tests = (folder, url) => {
    writeText(w.path(folder, 'pom.xml'), '<artifactId>rest-assured</artifactId>');
    writeText(
      w.path(folder, 'src/test/java/ApiTest.java'),
      `class ApiTest { @Test void a() { given().get("${url}"); } }`,
    );
  };
  service('project/shop/cart-service', 'Cart');
  tests('project/QE_shop/basket-tests', '/cart/5');
  tests('project/QE_shop/other-ct', '/nothing/here');
  return w;
}
const pairs = (w) => readJson(w.path('testferry-projects/pairs.json'));
const ORDERS = [
  '--service',
  'project/shop/orders-service',
  '--tests',
  'project/QE_shop/orders-ct',
  '--db',
  'orders-db',
];

test('[REQ-21] suggests pairs by the endpoints that the tests call', (t) => {
  const w = grouped(t);
  const { code, out } = w.run('pair');
  assert.equal(code, 0, out);
  // The names have nothing in common, only the calls show the pair.
  assert.match(
    out,
    /cart\n +service +project\/shop\/cart-service\n +component tests +project\/QE_shop\/basket-tests/,
  );
  assert.match(
    out,
    /orders\n +service .*\n +component tests +project\/QE_shop\/orders-ct\n +database +orders-db\n +evidence +the tests call 2 of 3/,
  );
  assert.match(out, /Without a partner:\n +tests +project\/QE_shop\/other-ct\n/);
  assert.ok(!fs.existsSync(w.path('testferry-projects/pairs.json')));

  assert.match(w.run('pair', 'add', '--all').out, /Saved 2 pairs, not confirmed yet/);
  assert.deepEqual(Object.keys(pairs(w)), ['cart', 'orders']);
  assert.ok(Object.values(pairs(w)).every((p) => p.confirmed === ''));
});

test('[REQ-21] [REQ-12] uses a pair only after a person confirmed it', (t) => {
  const w = grouped(t);
  const added = w.run('pair', 'add', 'orders', ...ORDERS);
  assert.equal(added.code, 0, added.out);
  assert.match(added.out, /NEXT user: check the pair and confirm it/);
  assert.match(w.run('plan').out, /No pair is confirmed yet/);
  assert.match(w.run('next').out, /NEXT user: check that the repositories of orders belong together/);

  // Without a terminal nobody can answer, so nothing is confirmed.
  const silent = w.run('pair', 'confirm', 'orders');
  assert.equal(silent.code, 1);
  assert.match(silent.out, /Not confirmed\. A person confirms it with/);
  assert.equal(pairs(w).orders.confirmed, '');

  const yes = w.run('pair', 'confirm', 'orders', '--yes');
  assert.equal(yes.code, 0, yes.out);
  assert.match(w.run('plan').out, /3 endpoints/);
  const c = readJson(w.data('config.json'));
  assert.deepEqual([c.tests, c.initSchema, c.service], ['src/test/java', 'docker/init.sql', undefined]);
  assert.match(w.run('pair', 'confirm').out, /All pairs are confirmed/);
});

test('[REQ-21] asks for a new confirmation when a folder changes', (t) => {
  const w = grouped(t);
  w.run('pair', 'add', 'orders', ...ORDERS);
  w.run('pair', 'confirm', 'orders', '--yes');
  const changed = w.run('pair', 'set', 'orders', '--tests', 'project/QE_shop/other-ct');
  assert.match(changed.out, /Changed, not confirmed yet: orders/);
  assert.match(changed.out, /WARN no endpoint of the service is named in the tests/);
  const blocked = w.run('plan');
  assert.equal(blocked.code, 2);
  assert.match(blocked.out, /The pair orders is not confirmed/);
  assert.match(w.run('pair', 'set', 'orders', '--tests', 'project/QE_shop/orders-ct').out, /Changed/);
  w.run('pair', 'confirm', 'orders', '--yes');
  assert.match(w.run('pair', 'set', 'orders', '--db', 'orders-db').out, /Nothing changed/);

  // The same for a change by hand in the file.
  const file = pairs(w);
  file.orders.db = '';
  writeJson(w.path('testferry-projects/pairs.json'), file);
  assert.match(w.run('plan').out, /is not confirmed/);
  assert.match(w.run('pair').out, /CONFIRM +orders/);
});

test('[REQ-21] explains wrong input', (t) => {
  const w = grouped(t);
  const expected = [
    [['add', 'x', '--service', 'nothing', '--tests', 'orders-db'], /Folder not found: nothing/],
    [
      ['add', 'x', '--service', 'project/shop', '--tests', 'project/QE_shop'],
      /holds several repositories[\s\S]*cart-service/,
    ],
    [
      ['add', 'x', '--service', 'project/shop/cart-service', '--tests', 'project/shop/cart-service'],
      /the same folder/,
    ],
    [['add', '../x', ...ORDERS], /is not a name/],
    [['add', 'x'], /Usage: .*pair add <name>/],
    [['set', 'x', '--db', ''], /No pair x/],
    [['confirm', '--yes'], /All pairs|--yes needs/],
    [['remove', 'x'], /No pair x/],
    [['swap'], /Usage: .*pair \[list/],
  ];
  for (const [args, message] of expected) assert.match(w.run('pair', ...args).out, message, args.join(' '));
  assert.ok(!fs.existsSync(w.path('testferry-projects/pairs.json')));

  const swapped = w.run(
    'pair',
    'add',
    'x',
    '--service',
    'project/QE_shop/orders-ct',
    '--tests',
    'project/shop/orders-service',
  );
  assert.match(swapped.out, /WARN the service folder has no HTTP endpoint\. Are the two folders swapped\?/);
  assert.match(w.run('pair', 'add', 'y', ...ORDERS).out, /note|evidence/);
  assert.match(
    w.run('pair', 'add', 'z', ...ORDERS).out,
    /WARN project\/shop\/orders-service also belongs to the pair y/,
  );
  assert.match(w.run('pair', 'remove', 'z').out, /Removed: z/);
  assert.ok(!pairs(w).z);
  writeText(w.path('testferry-projects/pairs.json'), '{"a": {"service": "project\\shop"}}');
  assert.match(w.run('pair').out, /not valid JSON.*Write paths with "\/"/);
});

test('[REQ-21] accepts complete paths and Windows separators', (t) => {
  const w = grouped(t);
  const r = w.run(
    'pair',
    'add',
    'orders',
    '--service',
    `"${w.path('project/shop/orders-service')}"`,
    '--tests',
    'project\\QE_shop\\orders-ct\\',
  );
  assert.equal(r.code, 0, r.out);
  assert.equal(pairs(w).orders.service, 'project/shop/orders-service');
  assert.equal(pairs(w).orders.testRepo, 'project/QE_shop/orders-ct');
});

test('[REQ-21] works without a database repository', (t) => {
  const w = project(t);
  w.run('pair', 'set', 'orders', '--db', '');
  w.run('pair', 'confirm', 'orders', '--yes');
  const doctor = w.run('doctor');
  assert.equal(doctor.code, 0, doctor.out);
  assert.match(doctor.out, /note +no database repository in the pair/);
  w.run('prep', 'POST /api/v1/orders');
  assert.match(readText(w.data('work/OrderCreate.md')), /PKG_FEE\.CALC_FEE \| NOT FOUND/);
});

test('[REQ-21] takes over the setup of another project', (t) => {
  const w = project(t);
  fs.cpSync(w.path('orders-service'), w.path('second-service'), { recursive: true });
  w.run('pair', 'add', 'second', '--service', 'second-service', '--tests', 'orders-component-test');
  assert.match(w.run('pair', 'confirm', 'second', '--yes', '--like', 'nothing').out, /No project nothing/);
  assert.equal(w.run('pair', 'confirm', 'second', '--yes', '--like', 'orders').code, 0);
  const second = (f) => w.path('testferry-projects/second', f);
  assert.deepEqual(readJson(second('config.json')).outputs, readJson(w.data('config.json')).outputs);
  assert.equal(readText(second('templates/test.java.tpl')), readText(w.data('templates/test.java.tpl')));
  // The templates have to be proven again for this repository.
  assert.equal(readJson(second('approvals.json')).templates, false);
});

test('[REQ-21] moves the folders of version 0.4 into the pair', (t) => {
  const w = project(t);
  fs.rmSync(w.path('testferry-projects/pairs.json'));
  w.edit('config.json', (c) => {
    Object.assign(c, { service: 'orders-service', db: 'orders-db', testRepo: 'orders-component-test' });
  });
  assert.match(w.run('next').out, /NEXT user: check that the repositories of orders/);
  assert.equal(w.run('pair', 'confirm', 'orders', '--yes').code, 0);
  assert.equal(pairs(w).orders.testRepo, 'orders-component-test');
  assert.equal(readJson(w.data('config.json')).testRepo, undefined);
  assert.match(w.run('plan').out, /3 endpoints/);
});

test('[REQ-21] offers the templates of a finished project', (t) => {
  const w = project(t);
  fs.cpSync(w.path('orders-service'), w.path('second-service'), { recursive: true });
  w.run('pair', 'add', 'second', '--service', 'second-service', '--tests', 'orders-component-test');
  const r = w.answer(['pair', 'confirm'], ['yes', 'nothing', 'orders']);
  assert.match(
    r.out,
    /finished project\? orders, or empty[\s\S]*No finished project nothing[\s\S]*Confirmed: second/,
  );
  assert.equal(
    readText(w.path('testferry-projects/second/templates/test.java.tpl')),
    readText(w.data('templates/test.java.tpl')),
  );
  w.run('pair', 'set', 'second', '--db', 'orders-db');
  const no = w.answer(['pair', 'confirm'], ['n']);
  assert.equal(no.code, 1);
  assert.match(no.out, /Not confirmed\. Change it with/);
});

test('[REQ-21] asks for the folders in a terminal', (t) => {
  const w = grouped(t);
  // The answers of a person: two mistakes, then the right folders, no database, the proposed name, yes.
  const answers = [
    'nothing',
    'project/shop',
    'project/shop/orders-service',
    'project/QE_shop/orders-ct',
    '',
    '',
    'y',
  ];
  const r = w.answer(['pair', 'add'], answers);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Folder not found: nothing[\s\S]*holds several repositories[\s\S]*Confirmed: orders/);
  assert.match(w.run('plan').out, /3 endpoints/);
});
