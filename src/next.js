'use strict';
const { read, isFile, fail } = require('./util');
const { projectNames, CMD } = require('./paths');
const { json, placeholders, Project } = require('./project');
const { routineObject, stage } = require('./seed');
const { planRows } = require('./setup');
const { changes } = require('./changes');
const { isConfirmed } = require('./pairs');
const { oldSkills } = require('./workspace');
const { allPairs } = require('./pair');

const CORE = ['service', 'testRepo', 'tests', 'initSchema'];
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

// The next step of one case, or null when it is finished.
function caseStep(pr, n) {
  const st = stage(pr, n);
  const file = pr.rel(pr.caseFile(n));
  const s = pr.state(n);
  if (st === 'passed' || st === 'waiting' || (st === 'checked' && !pr.canRun)) return null;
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
  const cluster = pr.k(`work/${n}.cluster.log`);
  const result = pr.results().suites[n];
  if (st === 'blocked')
    return {
      who: 'user',
      what: `start the build again. In the last one a part of the stack was not reachable for ${n}`,
      run: pr.cmd('results <folder>'),
      read: isFile(cluster) ? pr.rel(cluster) : '',
      why: 'The tests did not fail, they could not run. Do not change them.',
      help: 'cluster',
    };
  if (st === 'partly run')
    return {
      who: 'agent',
      what: `find out why the build left out cases of ${n}: ${Object.keys(result.cases)
        .filter((id) => /skipped|not run/.test(result.cases[id].status))
        .join(', ')}`,
      read: pr.rel(pr.k('results.json')),
      run: pr.cmd(`build ${n}`),
      help: 'cluster',
    };
  if (st === 'failed' && result)
    return {
      who: 'agent',
      what: `find out why ${n} fails in the build${result.build ? ` ${result.build}` : ''}`,
      read: isFile(cluster) ? pr.rel(cluster) : pr.rel(pr.k('results.json')),
      edit: file,
      run: pr.cmd(`build ${n}${pr.canRun ? ' --run' : ''}`),
      help: 'fail',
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
// Every result depends on the right pair of repositories, so this comes before everything else.
const pairStep = (name) => ({
  who: 'user',
  what: `check that the repositories of ${name} belong together, and confirm the pair`,
  run: `${CMD} pair confirm ${name}`,
});
function setupStep(pr) {
  if (!pr.confirmed) return pairStep(pr.name);
  const core = openCore(pr);
  if (core.length === 1 && core[0] === 'initSchema')
    return {
      who: 'agent',
      what: 'create the init schema from the shared database. Do not enter a path by hand',
      run: pr.cmd('schema pull'),
      help: 'db',
      why: `If the repository has an init schema already, write its path as "initSchema" into ${pr.conf}.`,
    };
  if (core.length)
    return {
      who: 'agent',
      what: `set ${core.map((k) => `"${k}"`).join(', ')}`,
      edit: pr.conf,
      run: pr.cmd('doctor'),
      help: 'setup',
    };
  const t = stillSample(pr);
  if (t.length)
    return {
      who: 'agent',
      what: 'write the base class, the templates and the settings of the new tests',
      run: pr.cmd('kit'),
      help: 'setup',
      why: 'If the repository has converted tests with a style of their own, write templates for that style instead.',
    };
  const open = placeholders(pr.cfg);
  if (open.length)
    return {
      who: 'agent',
      what: `set ${open.join(', ')}`,
      edit: pr.conf,
      run: pr.cmd('doctor'),
      help: 'setup',
    };
  if (pr.approvals().templates) return null;
  if (require('./kit').usesKit(pr))
    return {
      who: 'user',
      what: 'approve the templates. They come from the kit of testferry',
      edit: pr.rel(pr.k('approvals.json')),
      why: 'Look at the generated files of the first case, then set "templates": true.',
    };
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
// A list with holes makes every number about coverage wrong, so the holes are closed first.
const openStep = (pr) => ({
  who: 'agent',
  what: `check ${pr.api.open.length} places that may hide an endpoint`,
  read: pr.rel(pr.k('apis.md')),
  edit: pr.conf,
  run: pr.cmd('explore'),
  help: 'explore',
});
function projectStep(pr) {
  const s = setupStep(pr);
  if (s) return s;
  if (pr.api.open.length)
    return isFile(pr.k('apis.md'))
      ? openStep(pr)
      : { who: 'agent', what: 'list the whole API of the service', run: pr.cmd('explore'), help: 'explore' };
  const rank = { failed: 0, 'partly run': 1, filled: 2, 'to fill': 3, checked: 4, blocked: 5 };
  const order = (n) => rank[stage(pr, n)] ?? 9;
  for (const n of pr.names().sort((a, b) => order(a) - order(b))) {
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
  const waiting = pr.names().filter((n) => stage(pr, n) === 'waiting');
  if (waiting.length && !left.length)
    return {
      who: 'user',
      what: `push the generated files and start a build. ${waiting.length} case files wait for its result`,
      run: pr.cmd('results <folder of the report>'),
      why: 'testferry does not deploy. Check the chart before: ' + pr.cmd('cluster'),
      help: 'cluster',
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
      what: `${n} is finished${pr.cfg.cluster ? ' here and waits for the next build' : pr.canRun ? '' : ' here, its test still has to run on the server'}. For another endpoint`,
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
    if (oldSkills().length)
      console.log(`WARN The Kiro skill belongs to another version of testferry. Run: ${CMD} reload`);
    const open = Object.entries(allPairs()).filter(([, p]) => !isConfirmed(p));
    if (pr) {
      console.log(`PROJECT ${pr.name}: ${summary(pr)}`);
      if (args[0] && !isFile(pr.caseFile(args[0])))
        fail(`No case ${args[0]}. Cases: ${pr.names().join(', ') || 'none'}`);
      if (args[0]) showNext(pr, args[0]);
      else print(projectStep(pr));
      const others = open.map(([n]) => n).filter((n) => n !== pr.name);
      if (others.length)
        console.log(`note Pairs that nobody confirmed yet: ${others.join(', ')}. See: ${CMD} pair`);
      return 0;
    }
    const names = projectNames();
    if (!names.length && !open.length) {
      print({
        who: 'agent',
        what: 'show the user which service and component test repositories belong together',
        run: `${CMD} pair`,
      });
      return 0;
    }
    for (const n of names) console.log(`PROJECT ${n}: ${summary(new Project(n))}`);
    if (open.length) {
      console.log(`Not confirmed: ${open.map(([n]) => n).join(', ')}`);
      if (names.every((n) => open.some(([o]) => o === n))) {
        print(pairStep(open[0][0]));
        return 0;
      }
    }
    print({ who: 'user', what: 'choose a project', run: `${CMD} next -p <project>` });
    return 0;
  },
};
module.exports = { nextCommands, showNext, print, openStep, projectStep };
