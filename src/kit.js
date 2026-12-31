'use strict';
const fs = require('fs');
const path = require('path');
const { PLACEHOLDER, read, isFile, uniq, fail, write, posix } = require('./util');
const { json, hash } = require('./project');
const { protectedBranch } = require('./reference');
const { missingClasses } = require('./templates');
const { Maven } = require('./maven');
const pom = require('./pom');

// Everything around a generated test that is the same for all of them: a base class, the loader of the CSV files, the
// comparison of JSON, templates that fit them, the settings of the report, and the libraries in pom.xml. All of it
// comes from src/kit. Nothing is taken from another repository.

const FILES = path.join(__dirname, 'kit');
const CLASSES = ['ComponentTest', 'TestData', 'JsonCheck'];
const text = (f) => read(path.join(FILES, f));

// The package that all existing tests share, and "component" below it.
function packageName(pr) {
  if (pr.cfg.kit && pr.cfg.kit.package) return pr.cfg.kit.package;
  const names = uniq(
    pr.tests.types.map((t) => (/^\s*package\s+([\w.]+)/m.exec(t.code) || [])[1]).filter(Boolean),
  );
  if (!names.length) return 'component';
  let parts = names[0].split('.');
  for (const n of names) {
    const p = n.split('.');
    parts = parts.filter((x, i) => parts.slice(0, i + 1).every((y, k) => y === p[k]));
  }
  if (parts[parts.length - 1] === 'component') return parts.join('.');
  return [...(parts.length > 1 ? parts : names[0].split('.').slice(0, 3)), 'component'].join('.');
}

// What the test repository has already.
function inspect(pr) {
  const maven = isFile(pr.p('pom.xml')) ? new Maven(pr.repo) : null;
  const classpath = maven ? maven.classpath() : new Map();
  const code = pr.tests.types.map((t) => t.code).join('\n');
  const imports = (re) => new RegExp(`^\\s*import\\s+(static\\s+)?${re}`, 'm').test(code);
  const has = (re) => [...classpath.keys()].some((k) => re.test(k));
  const own = pr.cfg.kit || {};
  const four =
    imports('org\\.junit\\.(Test|Before|runner)') ||
    (!imports('org\\.junit\\.jupiter\\.') && has(/^junit:junit$/) && !has(/junit-jupiter/));
  return {
    dialect: pr.dialect,
    maven,
    classpath,
    imports,
    has,
    junit: own.junit || (four && !imports('org\\.junit\\.jupiter\\.') ? 4 : 5),
    serenity: own.serenity !== false,
    // Tests in src/main/java are not in the scope "test".
    scope: /src\/main\//.test(posix(path.relative(pr.repo, pr.need('tests')))) ? '' : 'test',
  };
}

// Libraries that the kit needs. "seen" proves that the existing tests compile with it already.
function libraries(p) {
  const l = [];
  const need = (group, artifact, same, seen) => l.push({ group, artifact, same, seen });
  if (p.serenity) {
    const family = /^net\.serenity-bdd:serenity-/;
    need('net.serenity-bdd', 'serenity-core', family, 'net\\.(serenitybdd|thucydides)\\.');
    need(
      'net.serenity-bdd',
      'serenity-rest-assured',
      family,
      'net\\.serenitybdd\\.(rest|screenplay\\.rest)\\.',
    );
    if (p.junit === 5) need('net.serenity-bdd', 'serenity-junit5', family, 'net\\.serenitybdd\\.junit5\\.');
    else need('net.serenity-bdd', 'serenity-junit', family, 'net\\.serenitybdd\\.junit\\.');
  } else need('io.rest-assured', 'rest-assured', /^io\.rest-assured:/, 'io\\.restassured\\.');
  if (p.junit === 5)
    need('org.junit.jupiter', 'junit-jupiter', /^org\.junit\.jupiter:/, 'org\\.junit\\.jupiter\\.');
  else need('junit', 'junit', /^junit:junit$/, 'org\\.junit\\.(Test|Before)');
  const { group, artifact, key, seen } = p.dialect.driver;
  need(group, artifact, key, seen);
  return l;
}
// Is a library there, and if not, which version fits?
function missingLibraries(pr, p) {
  const versions = (pr.cfg.kit && pr.cfg.kit.versions) || {};
  const out = [];
  for (const l of libraries(p)) {
    const key = `${l.group}:${l.artifact}`;
    const there =
      l.group === p.dialect.driver.group
        ? p.has(p.dialect.driver.key)
        : l.artifact === 'junit-jupiter'
          ? p.has(/^org\.junit\.jupiter:junit-jupiter(-api)?$/)
          : p.classpath.has(key);
    if (there || p.imports(l.seen)) continue;
    const family = [...p.classpath].find(([k, v]) => l.same.test(k) && v.version && !/\$/.test(v.version));
    const set = versions[key] && versions[key] !== PLACEHOLDER ? versions[key] : '';
    out.push({
      ...l,
      key,
      version: set || (family ? family[1].version : '') || p.maven.downloaded(l.group, l.artifact),
    });
  }
  if (p.serenity) {
    const root = p.maven.load(pr.p('pom.xml'));
    if (!root.plugins.some((x) => x.artifact === 'serenity-maven-plugin')) {
      const [group, artifact] = ['net.serenity-bdd.maven.plugins', 'serenity-maven-plugin'];
      const family = [...p.classpath].find(
        ([k, v]) => /^net\.serenity-bdd:serenity-/.test(k) && v.version && !/\$/.test(v.version),
      );
      const added = out.find((x) => x.group === 'net.serenity-bdd');
      const set = versions[`${group}:${artifact}`];
      out.push({
        group,
        artifact,
        key: `${group}:${artifact}`,
        plugin: true,
        version:
          (set && set !== PLACEHOLDER && set) ||
          (family ? family[1].version : added ? added.version : '') ||
          p.maven.downloaded(group, artifact),
      });
    }
  }
  return out;
}
const block = (l, scope) =>
  l.plugin
    ? `<plugin>\n  <groupId>${l.group}</groupId>\n  <artifactId>${l.artifact}</artifactId>\n  <version>${l.version}</version>\n</plugin>`
    : `<dependency>\n  <groupId>${l.group}</groupId>\n  <artifactId>${l.artifact}</artifactId>\n  <version>${l.version}</version>\n${scope ? `  <scope>${scope}</scope>\n` : ''}</dependency>`;

// The stub server of the planned setup, otherwise Mountebank.
function stubTool(pr) {
  const own = (pr.cfg.kit || {}).stubs;
  if (own)
    return ['mountebank', 'wiremock'].includes(own)
      ? own
      : fail(`"kit.stubs" in ${pr.conf} must be mountebank or wiremock`);
  const f = pr.k('stack.json');
  const v = isFile(f) ? (json(f).parts || {}).stubs : '';
  return v === 'wiremock' ? 'wiremock' : 'mountebank';
}
function files(pr, p) {
  const pkg = packageName(pr);
  const four = p.junit === 4;
  const annotation = !p.serenity
    ? ''
    : four
      ? '@RunWith(SerenityRunner.class)\n'
      : '@ExtendWith(SerenityJUnit5Extension.class)\n';
  const imports = !p.serenity
    ? ['io.restassured.RestAssured']
    : four
      ? [
          'net.serenitybdd.junit.runners.SerenityRunner',
          'net.serenitybdd.rest.SerenityRest',
          'org.junit.runner.RunWith',
        ]
      : [
          'net.serenitybdd.junit5.SerenityJUnit5Extension',
          'net.serenitybdd.rest.SerenityRest',
          'org.junit.jupiter.api.extension.ExtendWith',
        ];
  const values = {
    package: pkg,
    annotation,
    imports: imports.map((i) => `import ${i};`).join('\n'),
    rest: p.serenity ? 'SerenityRest' : 'RestAssured',
    name: pr.name,
    url: pr.dialect.jdbc('localhost', pr.dialect.port, pr.dialect.service),
  };
  const put = (t) => t.replace(/@(package|annotation|imports|rest|name|url)@/g, (m, k) => values[k]);
  const root = posix(path.relative(pr.repo, pr.need('tests')));
  const resources = root.replace(/\/java$/, '/resources');
  const dir = `${root}/${pkg.replace(/\./g, '/')}`;
  const out = { repo: {}, templates: {} };
  for (const c of CLASSES) out.repo[`${dir}/${c}.java`] = put(text(`${c}.java`));
  if (
    p.serenity &&
    ![pr.p('serenity.properties'), pr.p('serenity.conf'), pr.p(`${resources}/serenity.properties`)].some(
      isFile,
    )
  )
    out.repo[`${resources}/serenity.conf`] = put(text('serenity.conf'));
  out.templates['templates/data.csv.tpl'] = text('data.csv.tpl');
  out.templates['templates/stub.json.tpl'] = text(`stub-${stubTool(pr)}.json.tpl`);
  out.templates['templates/test.java.tpl'] = put(text(`test-junit${p.junit}.java.tpl`));
  out.outputs = [
    { per: 'endpoint', template: 'templates/data.csv.tpl', path: `${resources}/component/{{suite}}.csv` },
    {
      per: 'stub',
      template: 'templates/stub.json.tpl',
      path: 'stubs/{{suite}}/{{caseId}}-{{stubIndex}}.json',
    },
    { per: 'endpoint', template: 'templates/test.java.tpl', path: `${dir}/{{testClass}}.java` },
  ];
  out.package = pkg;
  return out;
}

const record = (pr) => pr.k('kit.json');
const written = (pr) => (isFile(record(pr)) ? json(record(pr)).files || {} : {});
// Do the templates of the project come from here, without a change?
function usesKit(pr) {
  const l = written(pr);
  const own = (pr.cfg.outputs || []).map((o) => o.template);
  return own.length > 0 && own.every((t) => l[t] && isFile(pr.k(t)) && hash(read(pr.k(t))) === l[t]);
}

const kitCommands = {
  kit(pr, args, opt) {
    const p = inspect(pr);
    if (!p.maven)
      fail(
        'testferry adds the libraries to pom.xml, but the test repository has none. Gradle is not supported here',
      );
    const made = files(pr, p);
    const known = written(pr);
    const sample = (f) => !isFile(f) || /TESTFERRY-SAMPLE/.test(read(f));
    // Templates that somebody wrote are replaced only when the user asks for it.
    const foreign = Object.keys(made.templates).filter(
      (t) => !sample(pr.k(t)) && known[t] !== hash(read(pr.k(t))) && read(pr.k(t)) !== made.templates[t],
    );
    const replace = !foreign.length || opt.templates;
    const libs = missingLibraries(pr, p);
    const open = libs.filter((l) => !l.version);

    console.log(
      `JUnit ${p.junit}, ${p.serenity ? 'with' : 'without'} Serenity, package ${made.package}, ${pr.dialect.name}, stubs for ${stubTool(pr)}\n`,
    );
    const states = [];
    for (const [f, t] of [
      ...Object.entries(made.repo).map(([k, v]) => [k, v, pr.p(k)]),
      ...(replace ? Object.entries(made.templates).map(([k, v]) => [k, v, pr.k(k)]) : []),
    ].map(([k, v, at]) => [k, { at, text: v }])) {
      const now = isFile(t.at) ? read(t.at) : null;
      const mine =
        now !== null &&
        (now === t.text ||
          known[f] === hash(now) ||
          /TESTFERRY-SAMPLE/.test(now) ||
          (opt.templates && f in made.templates));
      const state =
        now === null ? 'create' : now === t.text ? 'same' : mine || opt.force ? 'update' : 'EDITED';
      states.push({ f, ...t, now, state });
      console.log(
        `${state.padEnd(7)} ${f}${state === 'EDITED' ? '  (changed by hand. --force replaces it)' : ''}`,
      );
    }
    for (const l of libs)
      console.log(`add     pom.xml: ${l.plugin ? 'plugin' : 'dependency'} ${l.key} ${l.version || '?'}`);
    for (const [k, v] of p.classpath)
      if (/serenity-core$|rest-assured:rest-assured$/.test(k) || p.dialect.driver.key.test(k))
        console.log(`note    ${k} ${v.version}${v.from ? ` comes with ${v.from}` : ' is in pom.xml'}`);

    if (!replace) {
      const lost = missingClasses(pr);
      console.log(
        `\nThe project has its own templates.${lost.length ? ` They use ${lost.join(', ')}, which this branch does not have.` : ''}\nNEXT user: decide. With --templates the kit replaces them, and the old ones go to templates-old/\nRUN  ${pr.cmd('kit --templates')}`,
      );
      return 1;
    }
    if (open.length) {
      const versions = Object.fromEntries(open.map((l) => [l.key, PLACEHOLDER]));
      console.log(
        `\nMaven has not downloaded these libraries yet, so testferry does not know which version your company uses.\nNEXT user: add the versions to ${pr.conf}\n${JSON.stringify({ kit: { versions } }, null, 2)}`,
      );
      return 1;
    }
    if (!opt.write) {
      console.log(
        `\nNothing written yet.\nRUN  ${pr.cmd(`kit${opt.templates ? ' --templates' : ''} --write`)}`,
      );
      return 0;
    }
    const on = protectedBranch(pr.repo);
    if (on && !opt.force) fail(`The test repository is on ${on}. Create a branch first, or use --force`);
    for (const t of foreign) {
      fs.mkdirSync(pr.k('templates-old'), { recursive: true });
      fs.renameSync(pr.k(t), pr.k(t.replace('templates/', 'templates-old/')));
    }
    for (const s of states) {
      if (s.state === 'EDITED') continue;
      write(s.at, s.text);
      known[s.f] = hash(s.text);
    }
    if (libs.length) {
      const f = pr.p('pom.xml');
      const crlf = fs.readFileSync(f).includes('\r\n');
      let t = read(f);
      for (const l of libs)
        t = pom.insert(t, l.plugin ? ['build', 'plugins'] : ['dependencies'], block(l, p.scope));
      if (!pom.parse(t)) throw new Error('pom.xml would be broken');
      write(f, crlf ? t.replace(/\n/g, '\r\n') : t);
    }
    write(record(pr), `${JSON.stringify({ package: made.package, files: known }, null, 2)}\n`);
    const own = json(pr.k('config.json'));
    own.outputs = made.outputs;
    own.csvDelimiter = ',';
    const commands = own.commands || {};
    if (!commands.compile || commands.compile === PLACEHOLDER) commands.compile = 'mvn -q test-compile';
    if (commands.test === undefined || commands.test === PLACEHOLDER)
      commands.test = 'mvn -q test -Dtest={{testClass}}';
    own.commands = commands;
    write(pr.k('config.json'), `${JSON.stringify(own, null, 2)}\n`);
    console.log(
      `\nWritten. pom.xml was edited, not replaced. Check with: git diff\nNEXT agent: compile the test repository\nRUN  ${commands.compile}`,
    );
    return states.some((s) => s.state === 'EDITED') ? 1 : 0;
  },
};

module.exports = { inspect, usesKit, kitCommands };
