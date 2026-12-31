'use strict';
// Proves "schema pull" with a real Oracle database: reads the invented shared schema SIT through an MCP server, loads
// the written files into the empty schema FRESH with the script of the Helm chart, reads FRESH in the same way, and
// compares both results. Usage: node scripts/oracle-pull.js <container>
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');

const container = process.argv[2] || 'oracle';
const root = path.join(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'testferry pull-'));
const run = (command, args, options = {}) => {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...options });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const docker = (args, input) => {
  const r = run('docker', args, { input });
  if (r.code) throw new Error(`docker ${args.join(' ')}\n${r.out}`);
  return r.out;
};
const sql = (login, text) => docker(['exec', '-i', container, 'sqlplus', '-S', '-L', ...login], text);
const list = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .map((f) => String(f).replace(/\\/g, '/'))
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();

// A workspace whose test repository has no init schema and no database repository yet.
function pull(user, mode = '') {
  const ws = path.join(work, user + mode);
  fs.cpSync(path.join(root, 'examples/orders-workspace'), ws, { recursive: true });
  const data = path.join(ws, 'testferry-projects/orders');
  const edit = (f, change) =>
    fs.writeFileSync(f, JSON.stringify(change(JSON.parse(fs.readFileSync(f, 'utf8')))));
  edit(path.join(data, 'config.json'), (c) => ({ ...c, initSchema: '?' }));
  fs.rmSync(path.join(ws, 'orders-component-test/docker'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.kiro/settings'), { recursive: true });
  const login = `${user}/${user}@//localhost/FREEPDB1`;
  fs.writeFileSync(
    path.join(ws, '.kiro/settings/mcp.json'),
    JSON.stringify({
      mcpServers: {
        'oracle-db': {
          command: 'node',
          args: [path.join(root, 'scripts/sqlplus-mcp.js'), container, login, mode],
        },
      },
    }),
  );
  const ferry = (...args) => {
    const r = run(process.execPath, [path.join(root, 'bin/testferry.js'), ...args], {
      env: { ...process.env, TESTFERRY_WORKSPACE: ws },
    });
    console.log(`--- ${args.join(' ')} (${user})\n${r.out}`);
    return r;
  };
  assert.equal(ferry('schema', 'pull').code, 1, 'a person has to approve first');
  edit(path.join(data, 'approvals.json'), (a) => ({ ...a, dbStructure: true }));
  assert.equal(ferry('schema', 'pull').code, 0);
  const wrote = ferry('schema', 'pull', '--write');
  assert.equal(wrote.code, 0);
  assert.match(ferry('schema', 'pull').out, /in the init schema already/);
  return { out: wrote.out, dir: path.join(ws, 'orders-component-test/db/schema'), ferry };
}

const broken = sql(['/', 'as', 'sysdba'], fs.readFileSync(path.join(__dirname, 'oracle-sit.sql'), 'utf8'));
assert.doesNotMatch(broken, /ORA-|SP2-|BROKEN/, broken);
const first = pull('sit');
const files = list(first.dir);
console.log(files.join('\n'));
assert.ok(!files.some((f) => /NOT_NEEDED|TRG_OFF/.test(f)));
for (const f of files)
  assert.doesNotMatch(fs.readFileSync(path.join(first.dir, f), 'utf8'), /\b(SIT|RATES_OWNER)\b/, f);
// The code names this table only in a text, so testferry has to say it.
assert.match(first.out, /PKG_FEE builds SQL at run time and names FEE_WORK/);
assert.equal(first.ferry('schema', 'pull', 'FEE_WORK', '--write').code, 0);

docker(['exec', '-u', '0', container, 'sh', '-c', 'rm -rf /schema && mkdir /schema']);
docker(['cp', `${first.dir}/.`, `${container}:/schema/`]);
docker(['cp', path.join(root, 'src/stack-files/ci/load-schema.sh'), `${container}:/tmp/load-schema.sh`]);
docker(['exec', '-u', '0', container, 'chmod', '-R', 'a+rwX', '/schema']);
const variables = [
  'APP_USER=fresh',
  'APP_USER_PASSWORD=fresh',
  'DB_SERVICE=FREEPDB1',
  'SCHEMA_RUN_AS=user',
].flatMap((v) => ['-e', v]);
const loaded = docker(['exec', ...variables, container, 'sh', '/tmp/load-schema.sh']);
console.log(loaded);
if (!/init schema loaded, 0 errors, 0 invalid objects/.test(loaded)) {
  console.log(docker(['exec', container, 'cat', '/tmp/schema.log']));
  throw new Error('the pulled schema does not load');
}

const second = pull('fresh');
second.ferry('schema', 'pull', 'FEE_WORK', '--write');
assert.deepEqual(list(second.dir), list(first.dir));
// Oracle rewrites some expressions with quotes around plain names. That is the same name.
const text = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/"([A-Z][A-Z\d_$#]*)"/g, '$1');
const different = list(first.dir).filter((f) => text(first.dir, f) !== text(second.dir, f));
for (const f of different) console.log(`DIFFERENT ${f}\n${text(first.dir, f)}\n---\n${text(second.dir, f)}`);
assert.deepEqual(different, []);
// The same from a server that refuses packages in a query and has a tool for DDL.
const careful = pull('sit', 'careful');
careful.ferry('schema', 'pull', 'FEE_WORK', '--write');
assert.doesNotMatch(careful.out, /not readable/);
assert.deepEqual(list(careful.dir), list(first.dir));
const other = list(first.dir).filter((f) => text(first.dir, f) !== text(careful.dir, f));
for (const f of other) console.log(`DIFFERENT ${f}\n${text(first.dir, f)}\n---\n${text(careful.dir, f)}`);
assert.deepEqual(other, []);
const fee = sql(
  ['fresh/fresh@//localhost/FREEPDB1'],
  "SET HEADING OFF FEEDBACK OFF\nINSERT INTO FEE_RULE VALUES ('GOLD', 1);\nSELECT 'FEE ' || PKG_FEE.CALC_FEE('GOLD', 15) FROM DUAL;\nEXIT\n",
);
assert.match(fee, /FEE 15/);
fs.rmSync(work, { recursive: true, force: true });
console.log('PULL CHECK PASSED');
