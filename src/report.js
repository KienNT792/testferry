'use strict';
const { write } = require('./util');
const { trace } = require('./trace');
const { json, placeholders } = require('./project');
const { table, stage } = require('./seed');
const { design, uncovered } = require('./design');

const RESULT = { passed: 'PASSED', failed: 'FAILED', blocked: 'BLOCKED' };
const LOCAL = 'PASSED LOCALLY';
const CASE = { ...RESULT, skipped: 'NOT RUN', 'not run': 'NOT RUN' };
const percent = (a, b) => (b ? `${Math.floor((100 * a) / b)}%` : 'n/a');

// Test completion report with traceability from the test basis to the cases and their results.
function report(pr) {
  const endpoints = pr.endpoints.map((e) => ({ key: `${e.verb} ${e.path}`, e }));
  const suites = pr.names().map((n) => {
    const spec = json(pr.caseFile(n));
    const found = endpoints.find((x) => x.key === spec.endpoint);
    const conditions = found ? design(pr.java, found.e, trace(pr.java, found.e.method)).conditions : [];
    const gaps = uncovered(conditions, spec);
    const skipped = conditions.filter((c) => (spec.skipped || {})[c.id]);
    return {
      n,
      spec,
      known: Boolean(found),
      result: RESULT[stage(pr, n)] || (stage(pr, n) === 'waiting' && pr.state(n).passed ? LOCAL : 'NOT RUN'),
      // Results of a build are known for each case, those of a run on this machine only for the whole file.
      build: ['passed', 'failed', 'blocked', 'partly run'].includes(stage(pr, n))
        ? pr.results().suites[n]
        : undefined,
      conditions,
      gaps,
      skipped,
    };
  });
  const cases = suites.flatMap((s) =>
    s.spec.cases.map((c) => ({
      s,
      c,
      result: s.build ? CASE[(s.build.cases[c.id] || {}).status] || 'NOT RUN' : s.result,
    })),
  );
  const tested = new Set(suites.map((s) => s.spec.endpoint));
  const ok = pr.approvals();
  const sum = (f) => suites.reduce((a, s) => a + f(s), 0);
  const conditions = sum((s) => s.conditions.length);
  const covered = conditions - sum((s) => s.gaps.length) - sum((s) => s.skipped.length);
  const by = (r) => cases.filter((x) => x.result === r).length;
  const basis = (c) => (c.oldTest ? `old test ${[].concat(c.oldTest).join(', ')}` : c.expected.from);
  const untested = endpoints.filter((x) => !tested.has(x.key)).map((x) => x.key);
  const left = pr.api.all.filter((e) => e.ignored);
  const open = suites.filter((s) => placeholders(s.spec).length).map((s) => s.n);
  const builds = [
    ...new Set(
      suites
        .filter((s) => s.build)
        .map((s) =>
          [s.build.build || 'without number', s.build.image && `image ${s.build.image}`, s.build.ran]
            .filter(Boolean)
            .join(', '),
        ),
    ),
  ];
  const lines = [
    `# Test report: ${pr.name}`,
    '',
    '## Summary',
    '',
    table(
      ['Measure', 'Value'],
      [
        [
          'Endpoints with cases',
          `${endpoints.length - untested.length} of ${endpoints.length} (${percent(endpoints.length - untested.length, endpoints.length)})`,
        ],
        ['Endpoints left out with a reason', left.length],
        ['Places that may hide an endpoint', pr.api.open.length],
        ['Cases passed', `${by('PASSED')} of ${cases.length}`],
        ['Cases failed', by('FAILED')],
        ['Cases blocked by the environment', by('BLOCKED')],
        ['Cases not run', by('NOT RUN')],
        ...(by(LOCAL) ? [['Cases passed on a developer machine only', by(LOCAL)]] : []),
        ...(builds.length ? [['Builds', builds.join('; ')]] : []),
        ['Test conditions covered', `${covered} of ${conditions} (${percent(covered, conditions)})`],
        ['Test conditions left out with a reason', sum((s) => s.skipped.length)],
      ],
    ),
    '',
    '## Traceability',
    '',
    table(
      ['Endpoint', 'Case', 'Name', 'Test basis', 'Conditions', 'Result'],
      cases.map(({ s, c, result }) => [
        s.spec.endpoint,
        c.id,
        c.name,
        basis(c),
        (c.covers || []).join(', '),
        result,
      ]),
    ),
    '',
    '## Residual risks',
    '',
    ...[
      ...pr.api.open.map((o) => `- ${o.key} (${o.at}) may be an endpoint that is missing here: ${o.why}.`),
      ...left.map((e) => `- ${e.key} is left out: ${e.ignored}`),
      ...ok.observed.map(
        (x) => `- ${x}: the expected values come from the running service, not from a specification.`,
      ),
      ...ok.lost.map((x) => `- ${x}: an assertion of the old test was given up.`),
      ...ok.fakes.map((x) => `- ${x}: the database routine is a fake, its logic is not tested.`),
      ...suites
        .filter((s) => !s.known)
        .map((s) => `- ${s.n}: the service has no endpoint ${s.spec.endpoint} any more.`),
      ...suites
        .filter((s) => (s.spec.notes || {}).messages)
        .map((s) => `- ${s.n}, messages: ${s.spec.notes.messages}`),
      ...open.map((n) => `- ${n}: the case file is not complete.`),
      ...suites
        .filter((s) => s.gaps.length)
        .map(
          (s) =>
            `- ${s.n}: ${s.gaps.length} conditions are not covered: ${s.gaps.map((c) => c.id).join('; ')}`,
        ),
      ...suites.flatMap((s) =>
        s.skipped.map((c) => `- ${s.n}: ${c.id} is left out: ${s.spec.skipped[c.id]}`),
      ),
    ],
    '',
    '## Endpoints without cases',
    '',
    ...(untested.length ? untested.map((k) => `- ${k}`) : ['none']),
    '',
  ];
  return { text: lines.join('\n'), cases: cases.length, passed: by('PASSED'), conditions, covered };
}

const reportCommands = {
  report(pr) {
    const r = report(pr);
    const file = pr.k('report.md');
    write(file, r.text);
    console.log(
      `${r.passed} of ${r.cases} cases passed, ${r.covered} of ${r.conditions} test conditions covered.`,
    );
    console.log(`Report: ${pr.rel(file)}`);
  },
};

module.exports = { report, reportCommands };
