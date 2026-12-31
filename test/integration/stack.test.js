'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { EXAMPLE, HOME, project, readJson, readText, writeText } = require('../support/workspace');

const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const SETUP = ['helm', 'Dockerfile', 'Jenkinsfile', 'run-tests.sh'];
const BASE = 'src/test/java/com/example/orders/ComponentTest.java';
// The test repository is on master without a setup. The branch "convert" has it.
function oldMaster(t) {
  const w = project(t);
  const dir = w.tests();
  git(dir, 'init', '-q');
  git(dir, 'checkout', '-q', '-b', 'convert');
  git(dir, 'add', '-Af');
  git(dir, 'commit', '-q', '-m', 'converted');
  git(dir, 'checkout', '-q', '-b', 'master');
  for (const f of [...SETUP, BASE]) fs.rmSync(w.tests(f), { recursive: true });
  return w;
}
const VALUES = [
  'cluster.namespace=component-tests',
  'cluster.eksName=',
  'cluster.eksRegion=',
  'cluster.pullSecret=',
  'cluster.serviceAccount=',
  'service.port=8080',
  'service.health=/health',
  'database.image=registry.example.com/oracle:21',
  'database.service=XEPDB1',
  'database.user=app',
  'database.password=invented',
  'database.initFolder=/container-entrypoint-initdb.d',
  'stubs.image=registry.example.com/wiremock:3',
  'stubs.ports=8080',
  'stubs.files=stubs',
  'redis.image=registry.example.com/redis:7',
  'kafka.image=registry.example.com/kafka:3',
  'tests.repository=registry.example.com/orders-component-test',
  'tests.baseImage=registry.example.com/maven:3',
  'tests.command=mvn -B test',
  'tests.env.SHARED_URL=',
  'jenkins.agent=docker',
];
const planned = (t) => {
  const w = oldMaster(t);
  for (const args of [
    ['stack', '--like', 'convert'],
    ['stack', 'set', ...VALUES],
  ]) {
    const r = w.run(...args);
    assert.equal(r.code, 0, r.out);
  }
  return w;
};

test('[REQ-26] finds the needed parts in a branch and copies no value from it', (t) => {
  const w = oldMaster(t);
  const before = git(w.tests(), 'status', '--porcelain');
  const r = w.run('stack', '--like', 'convert');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^create +chart +helm\/orders, reference: helm\/orders\/Chart\.yaml$/m);
  assert.match(r.out, /^create +kafka +the service uses it, reference: helm\/orders\/\S+:\d+$/m);
  assert.match(r.out, /^create +stubs +wiremock/m);
  assert.match(r.out, /^no +rabbitmq/m);
  assert.match(r.out, /WARN +1 parts of the Java setup are missing here.*stack code/);
  assert.match(r.out, /tests\.command .*\[mvn -B test\]/);
  assert.match(r.out, /NEXT user.*\nRUN .*stack fill/);
  const s = readJson(w.data('stack.json'));
  assert.equal(s.redis.image, '?');
  assert.equal(s.service.env.PRICE_SERVICE_URL, 'http://{stubs}:{stubsPort}');
  assert.equal(s.tests.env.SERVICE_URL, 'http://{service}:{port}');
  // Images are values of the reference. Neither the output nor the plan may show one.
  for (const text of [r.out, readText(w.data('stack.json'))])
    assert.doesNotMatch(text, /registry\.example\.com|faststart"|wiremock:3/);
  assert.equal(git(w.tests(), 'status', '--porcelain'), before);
  assert.equal(git(w.tests(), 'branch', '--show-current').trim(), 'master');
});

test('[REQ-26] asks about a part that only the reference has', (t) => {
  const w = oldMaster(t);
  const other = w.path('other');
  writeText(path.join(other, 'helm/x/Chart.yaml'), 'name: x\n');
  writeText(
    path.join(other, 'helm/x/values.yaml'),
    'rabbit:\n  image: secret.corp/rabbitmq:3\nmock:\n  image: mockserver:5\n',
  );
  writeText(path.join(other, 'helm/x/templates/a.yaml'), 'kind: ServiceAccount\n---\nkind: Ingress\n');
  writeText(path.join(other, 'pom.xml'), '<dependency><artifactId>serenity-core</artifactId></dependency>');
  const r = w.run('stack', '--like', 'other');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ASK +rabbitmq +only the reference has it, reference: helm\/x\/values\.yaml:2$/m);
  assert.match(r.out, /^ASK +stubs/m);
  assert.match(r.out, /uses MockServer/);
  assert.match(r.out, /also has: ServiceAccount, Ingress/);
  assert.doesNotMatch(r.out, /secret\.corp/);
  assert.match(w.run('stack', 'set', 'parts.rabbitmq=yes').out, /rabbitmq\.image/);
  assert.doesNotMatch(w.run('stack', 'set', 'parts.rabbitmq=no').out, /rabbitmq/);
  assert.match(w.run('stack', 'set', 'parts.stubs=mountebank').out, /stubs\.files/);
});

test('[REQ-26] plans without a reference and explains an unknown branch', (t) => {
  const w = oldMaster(t);
  assert.match(w.run('stack', 'write').out, /No setup is planned yet/);
  assert.match(w.run('doctor').out, /no Helm chart in the test repository.*stack --like/);
  const wrong = w.run('stack', '--like', 'nowhere');
  assert.equal(wrong.code, 2);
  assert.match(wrong.out, /No folder and no branch: nowhere.*Branches: convert, master/);
  assert.equal(w.run('stack', '--like=-x').code, 2);
  const r = w.run('stack');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ASK +stubs/m);
  assert.match(w.run('stack', 'dance').out, /Usage: .*stack \[code \| fill/);
  assert.match(w.run('stack', 'set').out, /Usage/);
  assert.match(w.run('stack', 'set', 'what=1').out, /Unknown value: what=1/);
  assert.match(w.run('stack', 'set', 'service.port=high').out, /is not a port/);
});

test('[REQ-26] asks a person for each value and keeps the answers', (t) => {
  const w = oldMaster(t);
  w.run('stack', '--like', 'convert');
  assert.equal(w.run('stack', 'fill').code, 2, 'an agent has no terminal');
  const script = w.path('fill.js');
  writeText(
    script,
    `const { Project } = require(${JSON.stringify(path.join(HOME, 'src/project'))});
const { stackCommands } = require(${JSON.stringify(path.join(HOME, 'src/stack'))});
const values = ${JSON.stringify(VALUES)};
let first = true;
const ask = async (q) => {
  if (first) { first = false; return ''; }
  return (values.shift() || '=').replace(/^[^=]*=/, '');
};
stackCommands.stack(new Project('orders'), ['fill'], {}, ask).then((c) => { process.exitCode = c || 0; });`,
  );
  // The order of the questions is the order of VALUES, except for the variable of the tests at the end.
  const text = readText(script).replace(
    '"tests.env.SHARED_URL=","jenkins.agent=docker"',
    '"jenkins.agent=docker","tests.env.SHARED_URL="',
  );
  writeText(script, text);
  const r = w.node(script);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Please enter a value/);
  const s = readJson(w.data('stack.json'));
  assert.equal(s.cluster.namespace, 'component-tests');
  assert.deepEqual(s.stubs.ports, [8080]);
  assert.equal(s.jenkins.agent, 'docker');
  assert.ok(!('SHARED_URL' in s.tests.env));
  w.run('stack');
  assert.deepEqual(readJson(w.data('stack.json')).stubs, s.stubs);
});

test('[REQ-26] writes a setup that passes the checks for the cluster', (t) => {
  const w = planned(t);
  const master = w.run('stack', 'write');
  assert.equal(master.code, 2);
  assert.match(master.out, /is on master\. Create a branch first/);
  git(w.tests(), 'checkout', '-q', '-b', 'setup');
  const r = w.run('stack', 'write');
  assert.equal(r.code, 0, r.out);
  assert.equal(readJson(w.data('config.json')).cluster.chart, 'helm/orders');
  fs.cpSync(path.join(EXAMPLE, 'orders-component-test/stubs'), w.tests('stubs'), { recursive: true });
  const check = w.run('cluster');
  assert.match(check.out, /helm\/orders: 0 errors, 0 warnings/, check.out);
  const all = fs
    .readdirSync(w.tests(), { recursive: true })
    .map(String)
    .filter((f) => /^(ci|helm|Dockerfile|Jenkinsfile)/.test(f) && fs.statSync(w.tests(f)).isFile());
  for (const f of all) assert.doesNotMatch(readText(w.tests(f)), /@[a-zA-Z]+@/, f);
  const chartFiles = fs.readdirSync(w.tests('helm/orders/templates')).sort();
  assert.deepEqual(chartFiles, [
    '_helpers.tpl',
    'database.yaml',
    'kafka.yaml',
    'redis.yaml',
    'service.yaml',
    'stubs.yaml',
    'tests.yaml',
  ]);
  assert.match(readText(w.tests('Jenkinsfile')), /agent \{ label 'docker' \}/);
  assert.match(readText(w.tests('helm/orders/values.yaml')), /REDIS_HOST: "\{\{ \.Release\.Name \}\}-redis"/);
});

test('[REQ-26] never replaces a file of somebody else', (t) => {
  const w = oldMaster(t);
  writeText(w.tests('Jenkinsfile'), 'old pipeline\n');
  writeText(w.tests('Dockerfile'), 'FROM old\n');
  w.run('stack', '--like', 'convert');
  w.run('stack', 'set', ...VALUES);
  git(w.tests(), 'checkout', '-q', '-b', 'setup');
  assert.equal(w.run('stack', 'write').code, 0);
  assert.equal(readText(w.tests('Jenkinsfile')), 'old pipeline\n');
  assert.equal(readText(w.tests('Dockerfile')), 'FROM old\n');
  assert.match(readText(w.tests('ci/build-image.sh')), /Dockerfile\.component-test/);
  assert.ok(fs.existsSync(w.tests('Jenkinsfile.component-test')));

  // An edit by hand stays, until somebody asks for the original.
  fs.appendFileSync(w.tests('ci/env.sh'), '# mine\n');
  const edited = w.run('stack', 'write');
  assert.equal(edited.code, 1);
  assert.match(edited.out, /EDITED +ci\/env\.sh/);
  assert.match(readText(w.tests('ci/env.sh')), /# mine/);
  assert.equal(w.run('stack', 'write', '--force').code, 0);
  assert.doesNotMatch(readText(w.tests('ci/env.sh')), /# mine/);

  // A part that is switched off disappears again.
  w.run('stack', 'set', 'parts.kafka=no');
  assert.match(w.run('stack', 'write').out, /remove +helm\/orders\/templates\/kafka\.yaml/);
  assert.ok(!fs.existsSync(w.tests('helm/orders/templates/kafka.yaml')));
});

test('[REQ-26] keeps a chart that exists already', (t) => {
  const w = project(t);
  const chart = readText(w.tests('helm/orders/values.yaml'));
  const plan = w.run('stack');
  assert.match(plan.out, /^keep +chart +helm\/orders exists already/m);
  w.run('stack', 'set', ...VALUES);
  const r = w.run('stack', 'write');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /keep +helm\/orders exists already/);
  assert.equal(readText(w.tests('helm/orders/values.yaml')), chart);
});

test('[REQ-26] does not lead another database to the Oracle container', (t) => {
  const w = oldMaster(t);
  const settings = w.path('orders-service/src/main/resources/application.yml');
  fs.appendFileSync(
    settings,
    `
second:
  datasource:
    jdbc-url: \${SECOND_URL}
    username: \${SECOND_USER}
    password: \${SECOND_PASSWORD}
    driver-class-name: com.microsoft.sqlserver.jdbc.SQLServerDriver
third:
  datasource:
    url: jdbc:sqlserver://old.example.com:1433;databaseName=X
`,
  );
  const r = w.run('stack', '--like', 'convert');
  assert.equal(r.code, 0, r.out);
  assert.match(
    r.out,
    /WARN +the service also uses SQL Server\. testferry writes no container, schema or data for it$/m,
  );
  assert.doesNotMatch(r.out, /old\.example\.com/);
  const { env } = readJson(w.data('stack.json')).service;
  assert.deepEqual(
    [env.SECOND_URL, env.SECOND_USER, env.SECOND_PASSWORD, env.THIRD_DATASOURCE_URL],
    ['?', '?', '?', '?'],
  );
  assert.match(env.DB_URL, /^jdbc:oracle/);
  assert.equal(env.DB_USER, '{dbUser}');
});

test('[REQ-26] sees another database in the build file alone', (t) => {
  const w = oldMaster(t);
  const pom = w.path('orders-service/pom.xml');
  writeText(
    pom,
    readText(pom).replace(
      '</project>',
      '<!-- --><dependency><artifactId>mssql-jdbc</artifactId></dependency></project>',
    ),
  );
  assert.match(w.run('stack').out, /also uses SQL Server/);
});

const at = (w, f) => w.tests('src/test/java/com/example/orders', f);
const COMPONENT = `package com.example.orders;

import com.example.orders.data.CsvLoader;
import org.junit.jupiter.api.BeforeAll;

abstract class ComponentTest {
    // OldName is only mentioned here.
    static final CsvLoader LOADER = new CsvLoader("config/loader.properties");
    static final Settings SETTINGS = null;
}
`;
// "master" is old. On the branch "convert" QA added classes and settings and edited pom.xml.
function converted(t, { crlf = false } = {}) {
  const w = project(t);
  const dir = w.tests();
  fs.rmSync(w.tests(BASE));
  const pom = w.tests('pom.xml');
  if (crlf) writeText(pom, readText(pom).replace(/\n/g, '\r\n'));
  writeText(at(w, 'Settings.java'), 'package com.example.orders;\nclass Settings {}\n');
  git(dir, 'init', '-q');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'checkout', '-q', '-b', 'master');
  git(dir, 'add', '-Af');
  git(dir, 'commit', '-q', '-m', 'old');
  git(dir, 'checkout', '-q', '-b', 'convert');
  const old = readText(pom);
  writeText(w.tests(BASE), COMPONENT);
  writeText(
    at(w, 'data/CsvLoader.java'),
    'package com.example.orders.data;\npublic class CsvLoader extends Base { Rows rows; }\n',
  );
  writeText(
    at(w, 'data/Base.java'),
    'package com.example.orders.data;\nclass Base { String password = "hunter22x"; }\n',
  );
  writeText(at(w, 'data/Rows.java'), 'package com.example.orders.data;\nclass Rows {}\n');
  writeText(at(w, 'data/OldName.java'), 'package com.example.orders.data;\nclass OldName {}\n');
  writeText(
    at(w, 'ConvertedTest.java'),
    'package com.example.orders;\nclass ConvertedTest extends ComponentTest { @Test void a() {} }\n',
  );
  writeText(at(w, 'Settings.java'), 'package com.example.orders;\nclass Settings { int changedByQa; }\n');
  const resources = (f) => w.tests('src/test/resources', f);
  writeText(
    resources('serenity.conf'),
    'serenity.project.name = "orders"\nbase.url = "https://orders-sit.corp.example.com"\n',
  );
  writeText(resources('config/loader.properties'), 'delimiter=,\n');
  writeText(resources('data/Converted.csv'), 'not needed\n');
  writeText(
    pom,
    old
      .replace('    <project.build', '    <serenity.version>4.2.0</serenity.version>\n    <project.build')
      .replace('<version>5.5.0</version>', '<version>5.6.0</version>')
      .replace(
        '  </dependencies>',
        `    <!-- reports -->
    <dependency>
      <groupId>net.serenity-bdd</groupId>
      <artifactId>serenity-core</artifactId>
      <version>\${serenity.version}</version>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <groupId>net.serenity-bdd.maven.plugins</groupId>
        <artifactId>serenity-maven-plugin</artifactId>
        <version>\${serenity.version}</version>
      </plugin>
    </plugins>
  </build>`,
      ),
  );
  git(dir, 'add', '-Af');
  git(dir, 'commit', '-q', '-m', 'converted');
  git(dir, 'checkout', '-q', 'master');
  return w;
}

test('[REQ-30] brings the Java part of a reference and edits the existing pom.xml', (t) => {
  for (const crlf of [false, true]) {
    const w = converted(t, { crlf });
    const pom = w.tests('pom.xml');
    // master went on in the meantime.
    const raw = fs
      .readFileSync(pom, 'utf8')
      .replace('<version>1.12.0</version>', '<version>1.13.0</version>');
    fs.writeFileSync(pom, raw);
    git(w.tests(), 'commit', '-qam', 'newer csv');
    const r = w.run('stack', 'code', '--like', 'convert');
    assert.equal(r.code, 0, r.out);
    for (const line of [
      /^add +\S+\/ComponentTest\.java +\(used by the templates\)$/m,
      /^add +\S+\/data\/CsvLoader\.java +\(used by ComponentTest\)$/m,
      /^add +\S+\/data\/Base\.java +\(used by CsvLoader\)$/m,
      /^add +\S+\/data\/Rows\.java/m,
      /^add +\S+\/serenity\.conf +\(test framework\)$/m,
      /^add +\S+\/config\/loader\.properties +\(read by a class\)$/m,
      /^change +\S+\/Settings\.java/m,
      /^add +pom\.xml: property serenity\.version$/m,
      /^add +pom\.xml: dependency net\.serenity-bdd:serenity-core$/m,
      /^add +pom\.xml: plugin net\.serenity-bdd\.maven\.plugins:serenity-maven-plugin$/m,
      /^change +pom\.xml: dependency io\.rest-assured:rest-assured$/m,
      /WARN +\S+Base\.java may contain a password or a key \(line 2\)/,
      /WARN +\S+serenity\.conf has fixed addresses \(line 2\)/,
      /Nothing written yet[\s\S]*stack code --write/,
    ])
      assert.match(r.out, line);
    assert.doesNotMatch(r.out, /OldName|ConvertedTest|Converted\.csv|commons-csv|hunter22x|corp\.example/);
    assert.equal(git(w.tests(), 'status', '--porcelain'), '');

    // The reference is remembered by "stack".
    w.run('stack', '--like', 'convert');
    assert.match(w.run('stack', 'code', '--write').out, /is on master/);
    git(w.tests(), 'checkout', '-q', '-b', 'setup');
    const written = w.run('stack', 'code', '--write');
    assert.equal(written.code, 0, written.out);
    assert.match(written.out, /5 files added|6 files added/);
    const after = fs.readFileSync(pom, 'utf8');
    assert.equal(after.includes('\r\n'), crlf);
    const text = after.replace(/\r\n/g, '\n');
    assert.match(text, /<version>1\.13\.0<\/version>/, 'the change of master stays');
    assert.match(text, /<version>5\.6\.0<\/version>/);
    assert.match(text, /\n {4}<serenity\.version>4\.2\.0<\/serenity\.version>\n {2}<\/properties>/);
    assert.match(
      text,
      /\n {4}<dependency>\n {6}<groupId>net\.serenity-bdd<\/groupId>[\s\S]*\n {4}<\/dependency>\n {2}<\/dependencies>/,
    );
    assert.match(
      text,
      /\n {2}<build>\n {4}<plugins>\n {6}<plugin>\n {8}<groupId>net\.serenity[\s\S]*\n {6}<\/plugin>\n {4}<\/plugins>\n {2}<\/build>\n<\/project>\n$/,
    );
    const again = w.run('stack', 'code');
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /Nothing is missing/);
  }
});

test('[REQ-30] replaces nothing that both sides changed', (t) => {
  const w = converted(t);
  git(w.tests(), 'checkout', '-q', '-b', 'setup');
  writeText(at(w, 'Settings.java'), 'package com.example.orders;\nclass Settings { int mine; }\n');
  w.replace(w.tests('pom.xml'), '<version>5.5.0</version>', '<version>5.4.0</version>');
  const r = w.run('stack', 'code', '--like', 'convert', '--write');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^DIFFERS +\S+Settings\.java/m);
  assert.match(r.out, /^DIFFERS +pom\.xml: dependency io\.rest-assured:rest-assured/m);
  assert.match(readText(at(w, 'Settings.java')), /mine/);
  assert.match(readText(w.tests('pom.xml')), /<version>5\.4\.0<\/version>/);
});

test('[REQ-30] explains what a reference cannot give', (t) => {
  const w = oldMaster(t);
  assert.match(w.run('stack', 'code').out, /Name the branch or folder/);
  const other = w.path('other');
  writeText(path.join(other, 'pom.xml'), '<project><dependencies><dependency><artifactId>a</artifactId>');
  writeText(path.join(other, 'module/pom.xml'), '<project/>');
  const r = w.run('stack', 'code', '--like', 'other');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ComponentTest is in neither the reference nor a library/);
  assert.match(r.out, /pom\.xml cannot be read as XML/);
  assert.match(r.out, /module\/pom\.xml exists only in the reference/);
});
