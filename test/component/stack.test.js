'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { target, yaml, answer } = require('../../src/stack');
const { HOME, javaFolder } = require('../support/workspace');

test('[REQ-26] leads each address to a part of the release', () => {
  const s = { parts: { stubs: 'wiremock' } };
  const cases = [
    [
      'spring.datasource.url',
      'jdbc:oracle:thin:@db.example.com:1521/X',
      'jdbc:oracle:thin:@{database}:1521/{dbService}',
    ],
    ['ORACLE_URL', '', 'jdbc:oracle:thin:@{database}:1521/{dbService}'],
    ['spring.datasource.username', 'x', '{dbUser}'],
    ['DB_PASSWORD', '', '{dbPassword}'],
    ['DB_HOST', '', '{database}'],
    ['DB_PORT', '', '1521'],
    ['DB_POOL', '', null],
    ['spring.redis.host', 'x', '{redis}'],
    ['spring.redis.port', '1', '6379'],
    ['REDIS_URL', '', 'redis://{redis}:6379'],
    ['redis.nodes', 'x', '{redis}:6379'],
    ['redis.ttl', '5', null],
    ['spring.kafka.bootstrap-servers', 'x', '{kafka}:9092'],
    ['kafka.group', 'x', null],
    ['spring.rabbitmq.host', 'x', '{rabbitmq}'],
    ['spring.rabbitmq.port', '1', '5672'],
    ['spring.rabbitmq.addresses', 'x', '{rabbitmq}:5672'],
    ['spring.rabbitmq.username', 'x', '{mqUser}'],
    ['spring.rabbitmq.password', 'x', '{mqPassword}'],
    ['rabbitmq.queue', 'x', null],
    ['price.url', 'https://prices.example.com/api/v1', 'http://{stubs}:{stubsPort}/api/v1'],
    ['price.url', 'https://prices.example.com/', 'http://{stubs}:{stubsPort}'],
    ['page.size', '20', null],
  ];
  for (const [name, value, expected] of cases)
    assert.equal(target(name, value, s), expected, `${name} ${value}`);
  assert.equal(target('price.url', 'https://prices.example.com', { parts: { stubs: false } }), null);
});

test('[REQ-26] checks each answer', () => {
  const ok = [
    [{ rule: 'port' }, '8080', 8080],
    [{ rule: 'port', suggestion: '9090' }, '', 9090],
    [{ rule: 'ports' }, '4545, 4546', [4545, 4546]],
    [{ rule: 'yesno' }, 'Yes', true],
    [{ rule: 'yesno' }, 'n', false],
    [{ rule: 'tool' }, 'wiremock', 'wiremock'],
    [{ rule: 'text', optional: 'x', suggestion: 'a' }, '-', ''],
    [{ rule: 'image' }, 'registry.example.com:5000/a/b:1.2', 'registry.example.com:5000/a/b:1.2'],
  ];
  for (const [q, text, expected] of ok) assert.deepEqual(answer(q, text), expected, text);
  const bad = [
    [{ rule: 'port' }, '0'],
    [{ rule: 'port' }, '65536'],
    [{ rule: 'ports' }, '80,x'],
    [{ rule: 'yesno' }, 'maybe'],
    [{ rule: 'tool' }, 'mockserver'],
    [{ rule: 'image' }, 'a b'],
    [{ rule: 'image' }, 'a"; rm -rf /'],
    [{ rule: 'name' }, 'Upper_Case'],
    [{ rule: 'folder' }, '../outside'],
    [{ rule: 'text' }, ''],
    [{ rule: 'text' }, '-'],
  ];
  for (const [q, text] of bad) assert.throws(() => answer(q, text), /./, text);
});

test('[REQ-26] writes YAML that keeps text as text', () => {
  assert.equal(
    yaml({ a: 'yes', b: 1, c: [], d: {}, e: ['x: y', 2], f: { g: '1' } }),
    'a: "yes"\nb: 1\nc: []\nd: {}\ne:\n  - "x: y"\n  - 2\nf:\n  g: "1"\n',
  );
});

test('[REQ-26] joins stub files of all forms into one imposter for each port', (t) => {
  const run = (dir) => {
    const r = spawnSync(
      process.execPath,
      [path.join(HOME, 'src/stack-files/ci/mountebank.js'), dir, '4545'],
      { encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).imposters;
  };
  const dir = javaFolder(t, {
    'a.json': '{"port":4545,"name":"first","stubs":[{"id":1}]}',
    'b.json':
      '{"imposters":[{"port":4546,"protocol":"tcp","stubs":[{"id":2}]},{"port":"4545","stubs":[{"id":3}]}]}',
    'more/c.json': '\uFEFF{"responses":[{"id":4}]}',
    'more/d.json': '[{"responses":[{"id":5}]}]',
    'readme.txt': 'no JSON',
  });
  const imposters = run(dir);
  // The last stub of an HTTP port answers all requests that no other stub fits.
  const last = imposters[0].stubs.pop();
  assert.equal(last.predicates, undefined);
  assert.equal(last.responses[0].is.statusCode, 404);
  assert.deepEqual(imposters, [
    {
      protocol: 'http',
      port: 4545,
      name: 'first',
      stubs: [{ id: 1 }, { id: 3 }, { responses: [{ id: 4 }] }, { responses: [{ id: 5 }] }],
    },
    { protocol: 'tcp', port: 4546, stubs: [{ id: 2 }] },
  ]);
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true });
  assert.deepEqual(run(dir), [{ protocol: 'http', port: 4545, stubs: [last] }]);
});
