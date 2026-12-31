'use strict';
const fs = require('fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { built, project, readJson, readText, writeJson, writeText } = require('../support/workspace');

const chart = (w, f = '') => w.tests('helm/orders', f);

test('[REQ-24] finds nothing to complain about in the example', (t) => {
  const w = built(t, { cluster: true });
  const r = w.run('cluster');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^helm\/orders: 0 errors, 0 warnings\n/);
});

test('[REQ-24] finds every mistake that breaks tests only in the cluster', (t) => {
  const w = built(t, { cluster: true });
  const tests = chart(w, 'templates/tests.yaml');
  const app = chart(w, 'templates/app.yaml');
  const jenkins = w.tests('Jenkinsfile');
  const mistakes = [
    [/WARN +the Job has no backoffLimit/, () => w.replace(tests, 'backoffLimit: 0', '# none')],
    [/WARN +backoffLimit is 3/, () => w.replace(tests, 'backoffLimit: 0', 'backoffLimit: 3')],
    [
      /WARN +restartPolicy OnFailure/,
      () => w.replace(tests, 'restartPolicy: Never', 'restartPolicy: OnFailure'),
    ],
    [
      /WARN +parallelism above 1/,
      () => w.replace(tests, 'backoffLimit: 0', 'backoffLimit: 0\n  parallelism: 4'),
    ],
    [
      /WARN +1 addresses look like a shared environment.*app\.yaml:\d+/,
      () => w.replace(app, 'http://{{ .Release.Name }}-stubs:8080', 'https://price.uat.example.com'),
    ],
    [
      /does not set 1 addresses of the service.*price-service\.url/,
      () => w.replace(app, 'PRICE_SERVICE_URL', 'OTHER'),
    ],
    [
      /nothing copies these into an image or into the chart: docker, stubs/,
      () => w.replace(jenkins, 'cp -r stubs docker/init.sql helm/orders/files/', 'true'),
    ],
    [/WARN +no script removes the release/, () => w.replace(jenkins, 'helm uninstall $RELEASE', 'true')],
    [/not removed in "post \{ always/, () => w.replace(jenkins, 'always {', 'success {')],
    [
      /ERROR src\/test\/resources\/data is left out by \.dockerignore/,
      () => writeText(w.tests('.dockerignore'), 'src/test/resources\n'),
    ],
    [
      /WARN +test classes run in parallel/,
      () =>
        writeText(
          w.tests('src/test/resources/junit-platform.properties'),
          'junit.jupiter.execution.parallel.enabled=true\n',
        ),
    ],
    [
      /fixed localhost addresses.*ComponentTest\.java:\d+/,
      () =>
        w.replace(
          w.tests('src/test/java/com/example/orders/ComponentTest.java'),
          'env("SERVICE_URL", "http://localhost:8080")',
          '"http://localhost:8080"',
        ),
    ],
    [
      /ERROR a ConfigMap or Secret gets \d+ KB of files/,
      () => writeText(chart(w, 'files/init.sql'), '-- long line\n'.repeat(120000)),
    ],
    [/ERROR "cluster\.chart" is not a Helm chart/, () => fs.rmSync(chart(w, 'Chart.yaml'))],
  ];
  const before = `${w.dir}-before`;
  fs.cpSync(w.tests(), before, { recursive: true });
  t.after(() => fs.rmSync(before, { recursive: true, force: true }));
  for (const [message, spoil] of mistakes) {
    spoil();
    const r = w.run('cluster');
    assert.match(r.out, message);
    assert.equal(r.code, /ERROR/.test(String(message)) ? 1 : 0, r.out);
    fs.rmSync(w.tests(), { recursive: true });
    fs.cpSync(before, w.tests(), { recursive: true });
  }
});

test('[REQ-24] takes the chart into the settings of a new project', (t) => {
  const w = project(t);
  fs.rmSync(w.path('testferry-projects'), { recursive: true });
  w.run('pair', 'add', 'orders', '--service', 'orders-service', '--tests', 'orders-component-test');
  w.run('pair', 'confirm', 'orders', '--yes');
  assert.deepEqual(readJson(w.data('config.json')).cluster, { chart: 'helm/orders' });
  w.edit('config.json', (c) => {
    delete c.cluster;
  });
  assert.match(w.run('doctor').out, /Helm chart found.*"chart": "helm\/orders"/);
  assert.match(w.run('cluster').out, /has no "cluster"/);
});

// The result of a build, as Surefire writes it. change: id or name -> content of the testcase element.
function report(w, change = {}) {
  const spec = readJson(w.data('cases/OrderCreate.json'));
  const body = spec.cases
    .filter((c) => change[c.id] !== 'missing')
    .map(
      (c) =>
        `<testcase name="${c.name}" classname="com.example.orders.OrderCreateTest">${change[c.id] || ''}</testcase>`,
    )
    .join('\n');
  writeText(
    w.path('report/TEST-OrderCreateTest.xml'),
    `<testsuite>${body}\n<testcase name="createOrder" classname="com.example.orders.legacy.OrderApiTest"/></testsuite>`,
  );
}
// The tests run only in the cluster.
function clusterOnly(t) {
  const w = built(t, { cluster: true });
  w.edit('config.json', (c) => {
    c.commands.test = '';
  });
  return w;
}

test('[REQ-23] [REQ-13] waits for a build and reads its result', (t) => {
  const w = clusterOnly(t);
  assert.match(w.run('build', 'OrderCreate').out, /finished here and waits for the next build/);
  assert.match(w.run('status').out, /waiting/);
  writeJson(w.data('approvals.json'), {
    templates: true,
    ignored: { 'GET /api/v1/orders/{orderId}': 'x', 'PUT /api/v1/orders/{orderId}/cancel': 'x' },
  });
  assert.match(
    w.run('next').out,
    /NEXT user: push the generated files and start a build\. 1 case files wait/,
  );

  report(w);
  const r = w.run('results', 'report', '--build', '128', '--image', 'orders:1.4.0');
  assert.equal(r.code, 0, r.out);
  assert.match(
    r.out,
    /Build 128: 12 results read\nOrderCreate: 11 passed\nnote 1 tests of the build belong to no case/,
  );
  assert.match(w.run('next').out, /1 passed\nNEXT nobody: all endpoints are done/);
  w.run('report');
  const text = readText(w.data('report.md'));
  assert.match(text, /\| Cases passed +\| 11 of 11 \|/);
  assert.match(text, /\| Builds \| 128, image orders:1\.4\.0 \|/);

  // A new version of the generated files needs a new result.
  w.edit('cases/OrderCreate.json', (s) => {
    s.cases[0].expected.body.fee = 1.5;
    s.cases[0].request.headers['X-Trace'] = 'a';
  });
  w.run('build', 'OrderCreate');
  assert.match(w.run('status').out, /waiting/);
});

test('[REQ-23] handles failed, blocked and missing cases differently', (t) => {
  const w = clusterOnly(t);
  const wrong =
    '<failure message="expected: &lt;201&gt; but was: &lt;500&gt;" type="AssertionFailedError">"password": "hunter22"</failure>';
  report(w, { 100001: wrong });
  const failed = w.run('results', 'report', '--build', '7');
  assert.equal(failed.code, 1);
  assert.match(
    failed.out,
    /OrderCreate: 10 passed, 1 failed\n +FAILED 100001 createOrder: expected: <201> but was: <500>/,
  );
  assert.match(
    failed.out,
    /NEXT agent: find out why OrderCreate fails in the build 7\nREAD .*OrderCreate\.cluster\.log/,
  );
  assert.doesNotMatch(readText(w.data('work/OrderCreate.cluster.log')), /hunter22/);
  w.run('report');
  assert.match(
    readText(w.data('report.md')),
    /\| 100001 \| createOrder \|.*\| FAILED \|\n.*\| 100002 .*\| PASSED \|/,
  );

  report(w, { 100001: '<error message="java.net.UnknownHostException: orders-8-app"/>' });
  const blocked = w.run('results', 'report', '--build', '8');
  assert.match(blocked.out, /BLOCKED 100001/);
  assert.match(w.run('next', 'OrderCreate').out, /NEXT user: start the build again[\s\S]*Do not change them/);

  report(w, { 100002: 'missing', 100003: '<skipped/>' });
  const partly = w.run('results', 'report');
  assert.match(partly.out, /9 passed, 1 skipped, 1 not run/);
  assert.match(
    partly.out,
    /NEXT agent: find out why the build left out cases of OrderCreate: 100002, 100003/,
  );

  // After a fix the case waits for the next build.
  assert.match(w.run('build', 'OrderCreate').out, /waits for the next build/);
});

test('[REQ-23] [REQ-19] keeps a run on this machine apart from the result of a build', (t) => {
  const w = built(t, { cluster: true });
  assert.match(w.run('run', 'OrderCreate').out, /PASS test run 2[\s\S]*waits for the next build/);
  w.run('report');
  assert.match(readText(w.data('report.md')), /\| Cases passed on a developer machine only \| 11 \|/);
  report(w);
  w.run('results', 'report');
  w.run('report');
  const text = readText(w.data('report.md'));
  assert.match(text, /\| Cases passed \| 11 of 11 \|/);
  assert.doesNotMatch(text, /developer machine/);
});

test('[REQ-23] ignores a build that is older than the generated files', (t) => {
  const w = clusterOnly(t);
  const outcome = (startTime) =>
    writeJson(w.path('serenity/a.json'), {
      name: 'createOrder',
      testCaseName: 'com.example.orders.OrderCreateTest',
      result: 'SUCCESS',
      startTime,
    });
  outcome('2020-01-01T10:00:00.5+07:00[Asia/Ho_Chi_Minh]');
  assert.match(
    w.run('results', 'serenity').out,
    /OrderCreate: ignored, the build ran before the files were generated/,
  );
  assert.match(w.run('status').out, /waiting/);
  outcome('2099-01-01T10:00:00Z');
  assert.match(w.run('results', 'serenity').out, /OrderCreate: 1 passed, 10 not run/);
});

test('[REQ-23] explains wrong input', (t) => {
  const w = clusterOnly(t);
  assert.match(w.run('results').out, /Usage: testferry results/);
  assert.match(w.run('results', 'nothing').out, /Not found: nothing/);
  writeText(w.path('report.zip'), 'x');
  assert.match(w.run('results', 'report.zip').out, /Unpack report\.zip first/);
  fs.mkdirSync(w.path('empty'));
  assert.match(w.run('results', 'empty').out, /No JUnit XML and no Serenity JSON/);
});

test('[REQ-25] expects messages only when the templates check them', (t) => {
  const w = project(t, { cluster: true });
  w.run('prep', 'POST /api/v1/orders', '--name', 'Without');
  assert.equal(readJson(w.data('cases/Without.json')).cases[0].messages, undefined);
  fs.rmSync(w.data('cases/Without.json'));
  const template = w.data('templates/test.java.tpl');
  const text = readText(template);
  writeText(
    template,
    text.replace('{{/cases}}', '{{#messages}}\n// {{to}} {{json body}}\n{{/messages}}\n{{/cases}}'),
  );
  w.run('prep', 'POST /api/v1/orders');
  assert.deepEqual(readJson(w.data('cases/OrderCreate.json')).cases[0].messages, [
    { to: 'order-created', body: '?' },
  ]);
});

test('[REQ-25] finds messages that nobody checks', (t) => {
  const w = built(t, { cluster: true });
  w.edit('cases/OrderCreate.json', (s) => {
    delete s.notes.messages;
  });
  assert.match(
    w.run('check').out,
    /WARN the endpoint sends messages.*Add "messages" to case 100001, 100003, 100004/,
  );
  w.edit('cases/OrderCreate.json', (s) => {
    for (const c of s.cases) c.messages = [{ to: 'order-created', body: '1' }];
  });
  const r = w.run('check');
  assert.equal(r.code, 1);
  assert.match(r.out, /ERROR cases expect messages, but no template has \{\{#messages\}\}/);
});
