'use strict';
const { PLACEHOLDER, read, isFile, fail } = require('./util');
const { projectNames, CMD } = require('./paths');
const { json, placeholders, Project } = require('./project');
const { routineObject, stage } = require('./seed');
const { planRows } = require('./setup');
const { changes } = require('./changes');

const CORE = ['service', 'db', 'testRepo', 'tests', 'initSchema'];
const openCore = (pr) =>
  CORE.filter((k) => {
    try {
      pr.need(k);
      return false;
    } catch {
      return true;
    }
  });
const stillSample = (pr) =>
  (pr.cfg.outputs || [])
    .filter((o) => !isFile(pr.k(o.template)) || /TESTFERRY-SAMPLE/.test(read(pr.k(o.template))))
    .map((o) => o.template);
const canRun = (pr) =>
  Boolean(pr.cfg.commands && pr.cfg.commands.test && pr.cfg.commands.test !== PLACEHOLDER);

// The next step of one case, or null when it is finished.
function caseStep(pr, n) {
  const st = stage(pr, n);
  const file = pr.rel(pr.caseFile(n));
  const s = pr.state(n);
  if (st === 'passed' || (st === 'checked' && !canRun(pr))) return null;
  const needs = (s.needs || []).filter((x) => !routineObject(pr.init, x));
  if (needs.length)
    return {
      who: 'user',
      what: `add the missing schema objects for ${n}: ${needs.join(', ')}`,
      run: pr.cmd(`schema add ${needs.join(',')} --write`),
      why: 'It changes the shared init schema. Without --write the command only shows the SQL.',
    };
  if (st === 'to fill')
    return {
      who: 'agent',
      what: `fill the ${placeholders(json(pr.caseFile(n))).length} open "?" of ${n}`,
      read: pr.rel(pr.k(`work/${n}.md`)),
      edit: file,
      run: pr.cmd(`build ${n}`),
      help: 'case',
    };
  if (st === 'failed')
    return {
      who: 'agent',
      what: `find out why the test of ${n} fails`,
      read: ['compile', 'test-run-1', 'test-run-2']
        .map((x) => pr.k(`work/${n}.${x}.log`))
        .filter(isFile)
        .map((f) => pr.rel(f))
        .pop(),
      edit: file,
      run: pr.cmd(`build ${n} --run`),
      help: 'fail',
    };
  if (st === 'filled')
    return { who: 'agent', what: `generate and check ${n}`, run: pr.cmd(`build ${n}`), help: 'case' };
  return {
    who: 'agent',
    what: `run the test of ${n}. The local stack must be up`,
    run: pr.cmd(`run ${n}`),
    help: 'fail',
  };
}
function setupStep(pr) {
  const core = openCore(pr);
  if (core.length)
    return {
      who: 'agent',
      what: `set ${core.map((k) => `"${k}"`).join(', ')}`,
      edit: pr.conf,
      run: pr.cmd('doctor'),
      help: 'setup',
    };
  const t = stillSample(pr);
  const open = placeholders(pr.cfg);
  if (t.length || open.length)
    return {
      who: 'agent',
      what: `write the templates${open.length ? ` and set ${open.join(', ')}` : ''}`,
      edit: [...t.map((x) => pr.rel(pr.k(x))), ...(open.length ? [pr.conf] : [])].join(', '),
      run: pr.cmd('doctor'),
      help: 'setup',
    };
  if (pr.approvals().templates) return null;
  const f = pr.k('work/compare.json');
  if (!isFile(f))
    return {
      who: 'agent',
      what: 'prove the templates with one converted test of QA',
      run: pr.cmd('gen <name> --compare'),
      help: 'setup',
    };
  const c = json(f);
  return {
    who: 'user',
    what: `approve the templates. The last comparison (${c.name}) had ${c.differs} files that differ`,
    run: pr.cmd(`gen ${c.name} --compare`),
    edit: pr.rel(pr.k('approvals.json')),
    why: 'Set "templates": true when only names, order and formatting differ.',
  };
}
function projectStep(pr) {
  const s = setupStep(pr);
  if (s) return s;
  const rank = { failed: 0, filled: 1, 'to fill': 2, checked: 3 };
  for (const n of pr.names().sort((a, b) => rank[stage(pr, a)] - rank[stage(pr, b)])) {
    const c = caseStep(pr, n);
    if (c) return c;
  }
  const ch = changes(pr);
  if (ch.changed.length) {
    const c = ch.changed[0];
    return {
      who: 'agent',
      what: `update ${c.n}: ${c.endpoint} changed in the service (${c.diff.slice(0, 3).join(', ')})`,
      run: pr.cmd(`prep "${c.endpoint}" --name ${c.n}`),
      help: 'case',
    };
  }
  if (ch.removed.length)
    return {
      who: 'user',
      what: `decide about ${ch.removed[0].n}: ${ch.removed[0].endpoint} no longer exists`,
      edit: pr.rel(pr.caseFile(ch.removed[0].n)),
      why: 'Delete the case and its generated files, or fix the endpoint in it.',
    };
  if (ch.ready.length)
    return {
      who: 'agent',
      what: `write the test of the new endpoint ${ch.ready[0].key}`,
      run: pr.cmd(`prep "${ch.ready[0].key}"`),
      help: 'new',
    };
  const left = planRows(pr).filter((r) => r.st === 'new');
  const r = left.find((x) => x.tests);
  if (r)
    return {
      who: 'agent',
      what: `start ${r.key} (${left.filter((x) => x.tests).length} endpoints with an old test are left)`,
      run: pr.cmd(`prep "${r.key}"`),
      help: 'case',
    };
  return left.length
    ? {
        who: 'user',
        what: `choose the next endpoint. ${left.length} are left and none has an old test that testferry can find`,
        run: pr.cmd('plan'),
      }
    : { who: 'nobody', what: 'all endpoints are done' };
}
function print(s) {
  console.log(`NEXT ${s.who}: ${s.what}`);
  for (const k of ['read', 'edit', 'run', 'why'])
    if (s[k]) console.log(`${k.toUpperCase().padEnd(4)} ${s[k]}`);
  if (s.help) console.log(`HELP ${CMD} guide ${s.help}`);
}
// Printed at the end of prep, build and run, so that the agent never has to guess.
function showNext(pr, n, failed) {
  if (failed)
    return print({
      who: 'agent',
      what: `fix the errors of ${n}`,
      edit: pr.rel(pr.caseFile(n)),
      run: pr.cmd(`build ${n}`),
      help: 'case',
    });
  const s = setupStep(pr) || caseStep(pr, n);
  return print(
    s || {
      who: 'agent',
      what: `${n} is finished${canRun(pr) ? '' : ' here, its test still has to run on the server'}. For another endpoint`,
      run: pr.cmd('next'),
    },
  );
}
function summary(pr) {
  const c = {};
  for (const n of pr.names()) {
    const s = stage(pr, n);
    c[s] = (c[s] || 0) + 1;
  }
  return (
    Object.entries(c)
      .map(([k, v]) => `${v} ${k}`)
      .join(', ') || 'no cases yet'
  );
}

const nextCommands = {
  next(pr, args) {
    if (pr) {
      console.log(`PROJECT ${pr.name}: ${summary(pr)}`);
      if (args[0] && !isFile(pr.caseFile(args[0])))
        fail(`No case ${args[0]}. Cases: ${pr.names().join(', ') || 'none'}`);
      if (args[0]) showNext(pr, args[0]);
      else print(projectStep(pr));
      return 0;
    }
    const names = projectNames();
    if (!names.length) {
      print({
        who: 'agent',
        what: 'register a project. See which repositories belong together',
        run: `${CMD} scan`,
      });
      return 0;
    }
    for (const n of names) console.log(`PROJECT ${n}: ${summary(new Project(n))}`);
    print({ who: 'user', what: 'choose a project', run: `${CMD} next -p <project>` });
    return 0;
  },
};
module.exports = { nextCommands, showNext };
