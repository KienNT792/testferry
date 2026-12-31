'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { project, readJson, readText, writeText } = require('../support/workspace');

const LIBRARY = path.join(__dirname, '../support/library');
const SCREENPLAY = `package com.example.orders;

import com.example.automation.*;
import com.example.automation.OrderMatcher;
import net.serenitybdd.screenplay.Actor;
import org.junit.jupiter.api.Test;

class GetOrderScreenTest {
    Actor actor = new Actor();
    OrderSteps steps;

    @Test
    void readsAnOrder() {
        actor.should(seeThat(new GetOrderQst(5), new OrderMatcher("NEW")), seeThat("status code", new GetOrderQst(5), equalTo(200)));
    }

    @Test
    void createsAnOrder() {
        actor.attemptsTo(CreateOrder.withDefaults());
        seeThatResponse("created", response -> response.statusCode(201).body("id", equalTo(7)));
    }

    @Test
    void cancelsAnOrder() {
        steps.cancel(5);
        steps.orderIsCancelled();
    }
}
`;
// The jars lie in the local Maven repository, like after a build. "core" is only a library of the library.
function workspace(t, { sources = false, version = '3.0' } = {}) {
  const w = project(t);
  for (const [artifact, v] of [
    ['core', '1.2'],
    ['automation', '3.0'],
  ]) {
    const dir = path.join(w.home, '.m2/repository/com/example', artifact, v);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(LIBRARY, `${artifact}-${v}.jar`), path.join(dir, `${artifact}-${v}.jar`));
    if (sources && artifact === 'automation')
      fs.copyFileSync(
        path.join(LIBRARY, 'automation-3.0-sources.jar'),
        path.join(dir, 'automation-3.0-sources.jar'),
      );
  }
  const pom = w.tests('pom.xml');
  writeText(
    pom,
    readText(pom)
      .replace('</properties>', `<automation.version>${version}</automation.version></properties>`)
      .replace(
        '</dependencies>',
        '<dependency><groupId>com.example</groupId><artifactId>automation</artifactId><version>${automation.version}</version></dependency></dependencies>',
      ),
  );
  w.screen = w.tests('src/test/java/com/example/orders/GetOrderScreenTest.java');
  writeText(w.screen, SCREENPLAY);
  return w;
}
const rows = (w) =>
  Object.fromEntries(
    [
      ...readText(w.data('work/old-tests.md')).matchAll(
        /^\| (GetOrderScreenTest#\w+) +\| (.+?) +\| (.+?) +\|$/gm,
      ),
    ].map((m) => [m[1].split('#')[1], [m[2], m[3]]]),
  );

test('[REQ-29] finds the endpoint of a test whose address lies in a library', (t) => {
  const w = workspace(t);
  const r = w.run('plan');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Old tests: (\d+) of \1 belong to an endpoint/);
  assert.deepEqual(rows(w), {
    readsAnOrder: ['GET /api/v1/orders/{orderId}', 'path in a library'],
    createsAnOrder: ['POST /api/v1/orders', 'path in a library'],
    cancelsAnOrder: ['PUT /api/v1/orders/{orderId}/cancel', 'path in a library'],
  });
  assert.match(w.run('explore').out, /old test/);
});

test('[REQ-29] loses no check that a library makes', (t) => {
  for (const sources of [false, true]) {
    const w = workspace(t, { sources });
    w.run(
      'prep',
      'GET /api/v1/orders/{id}',
      '--name',
      'GetOrder',
      '--old',
      'GetOrderScreenTest#readsAnOrder',
    );
    const packet = readText(w.data('work/GetOrder.md'));
    assert.match(packet, /A1 \[NOTE NEEDED\] seeThat\(new GetOrderQst\(5\), new OrderMatcher\("NEW"\)\)/);
    assert.match(packet, /A2 \[auto\] seeThat\("status code", new GetOrderQst\(5\), equalTo\(200\)\)/);
    // The packet shows what the matcher compares.
    assert.match(packet, /### Code in libraries[\s\S]*#### com\.example\.automation\.OrderMatcher/);
    if (sources) assert.match(packet, /```java[\s\S]*"ABC"\.equals\(response\.path\("symbol"\)\)/);
    else
      assert.match(
        packet,
        /matchesSafely\(Response\)\n +Response\.statusCode\(\)\n +200[\s\S]*"symbol"[\s\S]*String\.equals\(Object\)/,
      );
    assert.match(packet, new RegExp(`Behind them: .*work/library/BaseQst\\.txt`));
    assert.ok(fs.existsSync(w.data(`work/library/OrderMatcher.${sources ? 'java' : 'txt'}`)));

    w.run('prep', 'PUT /api/v1/orders/{orderId}/cancel', '--name', 'Cancel');
    assert.match(
      readText(w.data('work/Cancel.md')),
      /cancelsAnOrder[\s\S]*A1 \[NOTE NEEDED\] OrderSteps\.orderIsCancelled\(\.\.\.\) checks something inside/,
    );
    w.run('prep', 'POST /api/v1/orders', '--name', 'Create', '--old', 'GetOrderScreenTest#createsAnOrder');
    const created = readJson(w.data('cases/Create.json')).cases[0].expected;
    assert.deepEqual([created.code, created.fields], [201, { id: 7 }]);
  }
});

test('[REQ-29] names a missing library and accepts its path or the endpoint by hand', (t) => {
  const w = workspace(t);
  fs.rmSync(path.join(w.home, '.m2'), { recursive: true });
  const r = w.run('plan');
  assert.match(r.out, /WARN +3 old tests without an endpoint, \d with a guess by name/);
  assert.match(
    r.out,
    /WARN +\d classes come from a library that testferry cannot find: .*OrderMatcher.*"libraries"/,
  );
  assert.match(
    rows(w).readsAnOrder[1],
    /missing: com\.example\.automation\.\*, com\.example\.automation\.OrderMatcher/,
  );

  w.edit('config.json', (c) => ({
    ...c,
    oldTests: { 'GET /api/v1/orders/{id}': ['GetOrderScreenTest#readsAnOrder'] },
  }));
  w.run('plan');
  assert.deepEqual(rows(w).readsAnOrder, ['GET /api/v1/orders/{orderId}', 'named in config.json']);
  w.run('prep', 'GET /api/v1/orders/{id}', '--name', 'GetOrder');
  assert.match(
    readText(w.data('work/GetOrder.md')),
    /WARNING These classes come from a library that testferry cannot find/,
  );

  w.edit('config.json', (c) => ({ ...c, oldTests: { 'GET /typo': ['X'] } }));
  assert.match(w.run('plan').out, /names GET \/typo, which is no endpoint/);
  w.edit('config.json', (c) => ({ ...c, oldTests: {}, libraries: [LIBRARY] }));
  w.run('plan');
  assert.deepEqual(rows(w).cancelsAnOrder, ['PUT /api/v1/orders/{orderId}/cancel', 'path in a library']);
});

test('[REQ-29] finds libraries of another version, folder and build tool', (t) => {
  const w = workspace(t, { version: '9.9' });
  w.run('plan');
  assert.equal(rows(w).readsAnOrder[1], 'path in a library');
  // settings.xml may name another folder.
  fs.renameSync(path.join(w.home, '.m2/repository'), w.path('repo'));
  writeText(
    path.join(w.home, '.m2/settings.xml'),
    `<settings><localRepository>${w.path('repo')}</localRepository></settings>`,
  );
  w.run('plan');
  assert.equal(rows(w).readsAnOrder[1], 'path in a library');
  fs.rmSync(path.join(w.home, '.m2/settings.xml'));
  for (const a of ['core-1.2', 'automation-3.0']) {
    const dir = path.join(
      w.home,
      '.gradle/caches/modules-2/files-2.1/com.example',
      a.replace(/-.*/, ''),
      '1',
      'hash',
    );
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(LIBRARY, `${a}.jar`), path.join(dir, `${a}.jar`));
  }
  w.run('plan');
  assert.equal(rows(w).readsAnOrder[1], 'path in a library');
});

test('[REQ-29] follows helper classes of the test repository', (t) => {
  const w = project(t);
  const at = (f) => w.tests('src/test/java/com/example/orders', f);
  writeText(
    at('Paths.java'),
    'package com.example.orders;\nenum Paths { ORDER("/api/v1/orders/%s"), CANCEL("/api/v1/orders/{id}/cancel"); String p; Paths(String p) { this.p = p; } }\n',
  );
  writeText(
    at('CancelTask.java'),
    'package com.example.orders;\nclass CancelTask {\n  void performAs(Actor a) { rest().put(Paths.CANCEL.p); }\n}\n',
  );
  writeText(
    at('CancelScreenTest.java'),
    'package com.example.orders;\nclass CancelScreenTest {\n  @Test void cancels() { actor.attemptsTo(new CancelTask()); }\n}\n',
  );
  w.run('plan');
  assert.match(
    readText(w.data('work/old-tests.md')),
    /CancelScreenTest#cancels +\| PUT \/api\/v1\/orders\/\{orderId\}\/cancel +\| path in a helper class/,
  );
});
