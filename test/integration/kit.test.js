'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { project, readJson, readText, repositories, writeJson, writeText } = require('../support/workspace');

const VERSIONS = {
  'net.serenity-bdd:serenity-core': '4.2.9',
  'net.serenity-bdd:serenity-rest-assured': '4.2.9',
  'net.serenity-bdd:serenity-junit5': '4.2.9',
  'net.serenity-bdd:serenity-junit': '4.2.9',
  'com.oracle.database.jdbc:ojdbc8': '23.6.0.24.10',
};
const DIR = 'src/test/java/com/example/orders/legacy/component';
const git = (w, ...args) => spawnSync('git', ['-C', w.tests(), ...args], { encoding: 'utf8' });

// A repository with old tests only: no base class, no template, no Serenity and no JDBC driver.
function old(t, kit = { versions: VERSIONS }) {
  const w = repositories(t);
  fs.rmSync(w.tests('src/test/java/com/example/orders/ComponentTest.java'));
  const pom = readText(w.tests('pom.xml')).replace(
    / *<dependency>\s*<groupId>(com\.oracle|org\.apache\.commons|com\.fasterxml)[\s\S]*?<\/dependency>\n/g,
    '',
  );
  writeText(w.tests('pom.xml'), pom);
  const pair = ['--service', 'orders-service', '--tests', 'orders-component-test', '--db', 'orders-db'];
  for (const args of [
    ['pair', 'add', 'orders', ...pair],
    ['pair', 'confirm', 'orders', '--yes'],
  ]) {
    const r = w.run(...args);
    assert.equal(r.code, 0, r.out);
  }
  if (kit) w.edit('config.json', (c) => ({ ...c, kit }));
  return w;
}

test('[REQ-30] leads from old tests to generated tests without a template of the team', (t) => {
  const w = old(t);
  w.run('explore');
  const next = w.run('next');
  assert.match(next.out, /NEXT agent: write the base class.*\nRUN .*testferry\.js kit/);
  const plan = w.run('kit');
  assert.equal(plan.code, 0, plan.out);
  assert.match(plan.out, /JUnit 5, with Serenity, package com\.example\.orders\.legacy\.component/);
  assert.match(plan.out, /Nothing written yet/);
  assert.equal(fs.existsSync(w.tests(DIR)), false);

  const r = w.run('kit', '--write');
  assert.equal(r.code, 0, r.out);
  for (const f of ['ComponentTest', 'TestData', 'JsonCheck'])
    assert.match(readText(w.tests(DIR, `${f}.java`)), /^package com\.example\.orders\.legacy\.component;/);
  for (const f of fs.readdirSync(w.tests(DIR)))
    assert.doesNotMatch(readText(w.tests(DIR, f)), /@(package|imports|annotation|rest|name)@/);
  assert.match(readText(w.tests('src/test/resources/serenity.conf')), /orders/);
  const pom = readText(w.tests('pom.xml'));
  assert.equal(pom.match(/<artifactId>serenity-core<\/artifactId>/g).length, 1);
  assert.match(pom, /<artifactId>rest-assured<\/artifactId>/);
  assert.match(w.run('next').out, /NEXT user: approve the templates/);
  w.edit('approvals.json', (c) => ({ ...c, templates: true }));

  // The generated files use the classes, the templates and the paths of the kit.
  assert.equal(w.run('prep', 'POST /api/v1/orders', '--name', 'OrderCreate').code, 0);
  fs.cpSync(
    path.join(__dirname, '../../examples/orders-workspace/testferry-projects/orders/cases/OrderCreate.json'),
    w.data('cases/OrderCreate.json'),
  );
  const build = w.run('gen', 'OrderCreate');
  assert.equal(build.code, 0, build.out);
  const java = readText(w.tests(DIR, 'OrderCreateTest.java'));
  assert.match(java, /extends ComponentTest/);
  assert.doesNotMatch(java, /\{\{/);
  const stub = readJson(w.tests('stubs/OrderCreate/100001-1.json'));
  assert.equal(stub.predicates[0].equals.path, '/price-api/prices/ABC');

  // A second run changes nothing.
  const state = readText(w.tests('pom.xml'));
  const again = w.run('kit', '--write');
  assert.equal(again.code, 0, again.out);
  assert.doesNotMatch(again.out, /^(create|update|add) /m);
  assert.equal(readText(w.tests('pom.xml')), state);
});

test('[REQ-30] asks for versions that it cannot know', (t) => {
  const w = old(t, null);
  const r = w.run('kit', '--write');
  assert.equal(r.code, 1);
  assert.match(r.out, /NEXT user: add the versions/);
  assert.match(r.out, /"net\.serenity-bdd:serenity-core": "\?"/);
  assert.equal(fs.existsSync(w.tests(DIR)), false);
  // A downloaded version answers the question.
  for (const [k, v] of Object.entries(VERSIONS)) {
    const [g, a] = k.split(':');
    writeText(path.join(w.home, '.m2/repository', ...g.split('.'), a, v, `${a}-${v}.jar`), '');
  }
  assert.match(w.run('kit').out, /add +pom\.xml: plugin .*serenity-maven-plugin 4\.2\.9/);
});

test('[REQ-30] keeps files that were changed by hand, and Windows line ends', (t) => {
  const w = old(t);
  writeText(w.tests('pom.xml'), readText(w.tests('pom.xml')).replace(/\n/g, '\r\n'));
  assert.equal(w.run('kit', '--write').code, 0);
  assert.doesNotMatch(fs.readFileSync(w.tests('pom.xml'), 'utf8'), /[^\r]\n/);
  const base = w.tests(DIR, 'ComponentTest.java');
  const own = readText(base).replace('application/json', 'application/json; charset=utf-8');
  writeText(base, own);
  const r = w.run('kit', '--write');
  assert.equal(r.code, 1);
  assert.match(r.out, /^EDITED +.*ComponentTest\.java +\(changed by hand/m);
  assert.equal(readText(base), own);
  assert.equal(w.run('kit', '--write', '--force').code, 0);
  assert.notEqual(readText(base), own);
});

test('[REQ-30] replaces templates of the team only on request and keeps the old ones', (t) => {
  const w = project(t);
  const old = readText(w.data('templates/test.java.tpl'));
  const r = w.run('kit', '--write');
  assert.equal(r.code, 1);
  assert.match(r.out, /The project has its own templates[\s\S]*NEXT user: decide/);
  assert.equal(readText(w.data('templates/test.java.tpl')), old);
  w.edit('config.json', (c) => ({
    ...c,
    kit: { versions: VERSIONS, package: 'com.example.orders.component' },
  }));
  const replaced = w.run('kit', '--templates', '--write');
  assert.equal(replaced.code, 0, replaced.out);
  assert.equal(readText(w.data('templates-old/test.java.tpl')), old);
  assert.match(readText(w.data('templates/test.java.tpl')), /package com\.example\.orders\.component;/);
});

test('[REQ-30] follows JUnit 4, WireMock and a project without Serenity', (t) => {
  const w = old(t, { junit: 4, stubs: 'wiremock', versions: { ...VERSIONS, 'junit:junit': '4.13.2' } });
  assert.equal(w.run('kit', '--write').code, 0);
  assert.match(readText(w.tests(DIR, 'ComponentTest.java')), /@RunWith\(SerenityRunner\.class\)/);
  assert.match(readText(w.data('templates/test.java.tpl')), /import org\.junit\.Test;/);
  assert.match(readText(w.data('templates/stub.json.tpl')), /"urlPath/);

  const plain = old(t, { serenity: false, versions: VERSIONS });
  assert.equal(plain.run('kit', '--write').code, 0);
  assert.match(readText(plain.tests(DIR, 'ComponentTest.java')), /RestAssured\.given\(\)/);
  assert.doesNotMatch(readText(plain.tests('pom.xml')), /serenity/);
  plain.edit('config.json', (c) => ({ ...c, kit: { stubs: 'other' } }));
  assert.match(plain.run('kit').out, /must be mountebank or wiremock/);
});

test('[REQ-30] writes nothing on a main branch or without Maven', (t) => {
  const w = old(t);
  git(w, 'init', '-q');
  git(w, 'checkout', '-q', '-b', 'master');
  const r = w.run('kit', '--write');
  assert.equal(r.code, 2);
  assert.match(r.out, /is on master.*Create a branch/);
  git(w, 'checkout', '-q', '-b', 'feature/x');
  assert.equal(w.run('kit', '--write').code, 0);
  fs.rmSync(w.tests('pom.xml'));
  assert.match(w.run('kit').out, /Gradle is not supported/);
});

test('[REQ-30] writes stubs with a query and a request body in both formats', (t) => {
  for (const stubs of ['mountebank', 'wiremock']) {
    const w = old(t, { stubs, versions: VERSIONS });
    assert.equal(w.run('kit', '--write').code, 0);
    w.run('prep', 'POST /api/v1/orders', '--name', 'OrderCreate');
    const c = readJson(
      path.join(
        __dirname,
        '../../examples/orders-workspace/testferry-projects/orders/cases/OrderCreate.json',
      ),
    );
    const s = c.cases.find((x) => x.stubs && x.stubs.length).stubs[0];
    Object.assign(s, {
      path: '/price-api/prices?symbol=A%20B&day=1',
      method: 'POST',
      requestBody: { a: [1] },
    });
    writeJson(w.data('cases/OrderCreate.json'), c);
    const r = w.run('gen', 'OrderCreate');
    assert.equal(r.code, 0, r.out);
    const file = fs.readdirSync(w.tests('stubs/OrderCreate')).sort()[0];
    const text = JSON.stringify(readJson(w.tests('stubs/OrderCreate', file)));
    assert.match(text, /"\/price-api\/prices"/);
    assert.match(text, /"symbol":("A B"|\{"equalTo":"A B"\})/);
    assert.match(text, /"a":\[1\]/);
  }
});
