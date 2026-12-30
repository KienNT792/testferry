'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { render, parseTemplate } = require('../../src/template');

const run = (text, values) => render(text, values, 't');

test('[REQ-08] renders values, loops and empty sections', () => {
  const values = { a: [{ n: 1 }, { n: 2 }], b: [], c: { d: 'x' }, list: ['p', 'q'] };
  assert.equal(
    run('{{#a}}\n{{@index}}={{n}}{{^@last}},{{/@last}}\n{{/a}}\n{{^b}}none{{/b}}', values),
    '1=1,\n2=2\nnone',
  );
  assert.equal(run('{{c.d}}{{#c}}{{d}}{{/c}}', values), 'xx');
  assert.equal(run('{{#list}}{{.}};{{/list}}', values), 'p;q;');
});

test('[REQ-08] escapes values for each file type', () => {
  const v = { q: 'p,"q"', java: 'x"\\\n', xml: '<a b="&">', o: { k: 1 }, space: ' a' };
  assert.equal(run('{{csv q}}|{{csv space}}|{{csv o}}', v), '"p,""q"""|" a"|"{""k"":1}"');
  assert.equal(run('{{java java}}', v), 'x\\"\\\\\\n');
  assert.equal(run('{{xml xml}}', v), '&lt;a b=&quot;&amp;&quot;&gt;');
  assert.equal(run('{{json q}} {{json o}}', v), '"p,\\"q\\"" {"k":1}');
  assert.equal(run('{{pretty o}}', v), '{\n  "k": 1\n}');
});

test('[REQ-08] reports mistakes in a template', () => {
  assert.throws(() => run('{{x}}', {}), /no value for \{\{x\}\}/);
  assert.throws(() => parseTemplate('{{#x}}', 't'), /\{\{#x\}\} is not closed/);
  assert.throws(() => parseTemplate('{{#x}}{{/y}}', 't'), /does not close/);
  assert.throws(() => parseTemplate('{{upper x}}', 't'), /unknown filter "upper"/);
});
