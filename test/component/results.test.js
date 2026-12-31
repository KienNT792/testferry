'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { junit, serenity, resultsOf, worst } = require('../../src/results');

const short = (list) => list.map((t) => [t.names[0], t.status]);

test('[REQ-23] reads JUnit XML of Surefire', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.example.ATest" tests="5" time="1.2">
  <properties><property name="a" value="&lt;testcase&gt;"/></properties>
  <testcase name="ok" classname="com.example.ATest" time="0.1"/>
  <testcase classname='com.example.ATest' name='wrong > "x"'>
    <failure message="expected: &lt;201&gt; but was: &lt;500&gt;" type="org.opentest4j.AssertionFailedError"><![CDATA[stack <1> & more]]></failure>
  </testcase>
  <testcase name="late" classname="com.example.ATest"><error message="Connection refused" type="java.net.ConnectException">at x</error></testcase>
  <testcase name="off" classname="com.example.ATest"><skipped/></testcase>
  <testcase name="noise" classname="com.example.ATest"><system-out>Connection refused</system-out></testcase>
</testsuite>`;
  const list = junit(xml);
  assert.deepEqual(short(list), [
    ['ok', 'passed'],
    ['wrong > "x"', 'failed'],
    ['late', 'blocked'],
    ['off', 'skipped'],
    ['noise', 'passed'],
  ]);
  assert.equal(list[1].message, 'expected: <201> but was: <500>');
  assert.match(list[1].detail, /stack <1> & more/);
});

test('[REQ-23] tells an error of the environment from a failed test', () => {
  const status = (message) =>
    junit(`<testcase name="a" classname="A"><error message="${message}"/></testcase>`)[0].status;
  for (const m of [
    'java.net.UnknownHostException: orders-7-stubs',
    'ORA-12541: TNS:no listener',
    'expected: 200 but was: 503',
    'expected: &lt;200&gt; but was: &lt;504&gt;',
    'Failed to update metadata after 60000 ms',
  ])
    assert.equal(status(m), 'blocked', m);
  for (const m of [
    'expected: 200 but was: 500',
    'ORA-00942: table or view does not exist',
    'NullPointerException',
  ])
    assert.equal(status(m), 'failed', m);
});

const outcome = (o) =>
  serenity(JSON.stringify({ testCaseName: 'com.example.ATest', name: 'a', result: 'SUCCESS', ...o }));

test('[REQ-23] reads the JSON of a Serenity report', () => {
  assert.deepEqual(
    ['SUCCESS', 'FAILURE', 'ERROR', 'COMPROMISED', 'PENDING', 'IGNORED', 'ABORTED'].map(
      (r) => outcome({ result: r })[0].status,
    ),
    ['passed', 'failed', 'failed', 'blocked', 'skipped', 'skipped', 'skipped'],
  );
  const cause = {
    errorType: 'java.lang.AssertionError',
    message: 'wrong',
    rootCause: { errorType: 'java.net.ConnectException', message: 'x' },
  };
  const [o] = outcome({
    result: 'ERROR',
    testFailureCause: cause,
    startTime: '2026-12-31T08:00:00+07:00[Asia/Bangkok]',
  });
  assert.equal(o.status, 'blocked');
  assert.equal(o.message, 'wrong');
  assert.equal(o.ran, Date.parse('2026-12-31T01:00:00Z'));
  // Other files of the report, and files that are no JSON.
  for (const text of ['{"result": 1}', '[]', 'null', '{"name": "x", "type": "capability"}', '{broken'])
    assert.deepEqual(serenity(text), [], text);
});

test('[REQ-23] matches results with cases by id, name, title and data row', () => {
  const suite = { testClass: 'ATest' };
  const c = { id: '1003', name: 'rejectQuantityZero' };
  const find = (tests) => worst(resultsOf(tests, suite, c));
  const t = (type, name, status = 'passed') => ({ type, names: [name], status, source: 'JUnit' });
  for (const name of [
    'rejectQuantityZero',
    'rejectQuantityZero()',
    'rejectQuantityZero(String)[2]',
    'Reject quantity zero',
    '[3] 1003, zero',
    '1003 other title',
  ])
    assert.equal(find([t('com.x.ATest', name)]), 'passed', name);
  // An id is unique in the project, a name is not.
  assert.equal(find([t('com.x.CommonTest', '1003 x')]), 'passed');
  assert.equal(find([t('com.x.BTest', 'rejectQuantityZero')]), undefined);
  assert.equal(find([t('com.x.ATest', '11003 x'), t('com.x.ATest', 'rejectQuantityZeroAgain')]), undefined);
  // The preparation of the class failed: no test of it ran.
  assert.equal(find([t('com.x.ATest', '', 'failed')]), 'failed');
  assert.equal(find([t('com.x.ATest', 'com.x.ATest', 'blocked')]), 'blocked');

  const rows = outcome({
    result: 'FAILURE',
    dataTable: {
      headers: ['id'],
      rows: [
        { values: ['1002', 'a'], result: 'FAILURE' },
        { values: ['1003', 'b'], result: 'SUCCESS' },
      ],
    },
  });
  assert.equal(find(rows), 'passed');
  assert.equal(worst(resultsOf(rows, suite, { id: 1002, name: 'x' })), 'failed');
});

test('[REQ-23] trusts Serenity more than the JUnit file of the same run', () => {
  const c = { id: '7', name: 'a' };
  const list = [
    { type: 'ATest', names: ['a'], status: 'failed', source: 'JUnit' },
    { type: 'ATest', names: ['a'], status: 'blocked', source: 'Serenity' },
  ];
  assert.equal(worst(resultsOf(list, { testClass: 'ATest' }, c)), 'blocked');
});
