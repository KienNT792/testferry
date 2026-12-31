'use strict';
// Copies of the example workspace for the integration and system tests.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOME = path.resolve(__dirname, '../..');
const EXAMPLE = path.join(HOME, 'examples/orders-workspace');
const BIN = path.join(HOME, 'bin/testferry.js');
const readText = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const readJson = (f) => JSON.parse(readText(f));
const writeText = (f, text) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const writeJson = (f, value) => writeText(f, `${JSON.stringify(value, null, 2)}\n`);

class Workspace {
  // The folder name has a space on purpose: Windows user folders often have one.
  constructor() {
    this.dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'test ferry-')));
    this.home = path.join(this.dir, '.home');
    fs.mkdirSync(this.home);
  }
  path(...parts) {
    return path.join(this.dir, ...parts);
  }
  data(...parts) {
    return this.path('testferry-projects/orders', ...parts);
  }
  tests(...parts) {
    return this.path('orders-component-test', ...parts);
  }
  service(name) {
    return this.path('orders-service/src/main/java/com/example/orders', name);
  }
  run(...args) {
    return this.node(BIN, ...args);
  }
  node(...args) {
    const r = spawnSync(process.execPath, args, {
      cwd: this.dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        TESTFERRY_WORKSPACE: this.dir,
        HOME: this.home,
        USERPROFILE: this.home,
      },
    });
    return { code: r.status, out: (r.stdout + r.stderr).replace(/\r\n/g, '\n') };
  }
  // Runs a command that asks questions and gives the answers of a person.
  answer([command, ...args], answers) {
    const script = this.path('answer.js');
    writeText(
      script,
      `const answers = ${JSON.stringify(answers)};
const { pairCommands } = require(${JSON.stringify(path.join(HOME, 'src/pair'))});
const ask = async (question) => { console.log(question); return answers.shift(); };
pairCommands.${command}(null, ${JSON.stringify(args)}, {}, ask).then((code) => { process.exitCode = code; });`,
    );
    return this.node(script);
  }
  // Changes one JSON file of the project data.
  edit(file, change) {
    const f = this.data(file);
    const value = readJson(f);
    writeJson(f, change(value) || value);
  }
  replace(file, from, to) {
    const text = readText(file);
    if (!text.includes(from)) throw new Error(`${file} does not contain: ${from}`);
    writeText(
      file,
      text.replace(from, () => to),
    );
  }
  remove() {
    fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const copy = (from, to) => fs.cpSync(path.join(EXAMPLE, from), to, { recursive: true });

// The three repositories as they are before testferry is used.
function repositories(t) {
  const w = new Workspace();
  t.after(() => w.remove());
  for (const r of ['orders-service', 'orders-db', 'orders-component-test']) copy(r, w.path(r));
  for (const f of [
    'stubs',
    'src/test/resources/data',
    'src/test/java/com/example/orders/OrderCreateTest.java',
  ])
    fs.rmSync(w.tests(f), { recursive: true, force: true });
  const init = w.tests('docker/init.sql');
  const text = readText(init);
  writeText(init, text.slice(0, text.indexOf('CREATE TABLE FEE_RULE')).trimEnd() + '\n');
  return w;
}

// The project is registered and has templates. The commands are replaced by a script that needs no Maven:
// it fails in the second run when the file "leak" exists, and always when the file "broken" exists.
function project(t, { approved = true, cluster = false } = {}) {
  const w = repositories(t);
  for (const f of ['config.json', 'templates']) copy(`testferry-projects/orders/${f}`, w.data(f));
  copy('testferry-projects/pairs.json', w.path('testferry-projects/pairs.json'));
  writeJson(w.data('approvals.json'), { templates: approved });
  writeText(
    w.tests('fake-maven.js'),
    `const fs = require('fs');
const runs = fs.existsSync('runs') ? Number(fs.readFileSync('runs', 'utf8')) : 0;
fs.writeFileSync('runs', String(runs + 1));
console.log('running ' + process.argv[2] + ' with "password": "hunter22"');
if (fs.existsSync('broken') || (fs.existsSync('leak') && runs % 2 === 1)) {
  console.log('ERROR ORA-00001: unique constraint violated');
  process.exit(1);
}
`,
  );
  w.edit('config.json', (c) => {
    if (!cluster) delete c.cluster;
    c.commands = {
      compile: `"${process.execPath}" -e "0"`,
      test: `"${process.execPath}" fake-maven.js {{testClass}}`,
    };
  });
  return w;
}

// The case file of POST /orders is filled as well.
function filled(t, options) {
  const w = project(t, options);
  const r = w.run('prep', 'POST /api/v1/orders');
  if (r.code) throw new Error(r.out);
  copy('testferry-projects/orders/cases/OrderCreate.json', w.data('cases/OrderCreate.json'));
  return w;
}

// The missing schema objects are added and the files are generated.
function built(t, options) {
  const w = filled(t, options);
  for (const args of [
    ['schema', 'add', 'FEE_RULE,PKG_FEE.CALC_FEE', '--write'],
    ['build', 'OrderCreate'],
  ]) {
    const r = w.run(...args);
    if (r.code) throw new Error(r.out);
  }
  return w;
}

// A folder with single Java files, for tests of the analysis.
function javaFolder(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testferry-java-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) writeText(path.join(dir, name), text);
  return dir;
}

module.exports = {
  Workspace,
  HOME,
  EXAMPLE,
  BIN,
  readText,
  readJson,
  writeText,
  writeJson,
  repositories,
  project,
  filled,
  built,
  javaFolder,
};
