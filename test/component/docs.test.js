'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('../../src/template');
const { HOME, readText } = require('../support/workspace');

const GUIDES = ['docs/setup-guide.md', 'docs/setup-guide.vi.md'];
const blocks = (text) =>
  [...text.matchAll(/```(\w+)\n([\s\S]*?)```/g)].map(([, kind, body]) => ({ kind, body }));

test('[REQ-08] the templates in the setup guides give the files next to them', () => {
  const values = {
    method: 'POST',
    cleanupPairs: [['DELETE FROM CUSTOMER_ORDER', 'DELETE FROM ACCOUNT WHERE ID = 1']],
    cases: [
      {
        caseId: '1001',
        caseName: 'createOrder',
        dmlPairs: [["INSERT INTO ACCOUNT (ID, TIER) VALUES (1, 'GOLD')", '']],
        request: { path: '/api/v1/orders', body: { accountId: 1 } },
        expected: { code: 201, body: { status: 'PENDING' } },
      },
    ],
  };
  for (const guide of GUIDES) {
    const list = blocks(readText(path.join(HOME, guide)));
    for (const kind of ['csv', 'java']) {
      const i = list.findIndex((b) => b.kind === kind);
      assert.equal(render(list[i + 1].body, values, guide), list[i].body, `${guide}: ${kind}`);
    }
    for (const b of list.filter((x) => x.kind === 'json'))
      assert.doesNotThrow(() => JSON.parse(b.body), guide);
  }
});

test('[REQ-18] links inside a page lead to a heading', () => {
  const slug = (h) =>
    h
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s/g, '-');
  const pages = fs.readdirSync(path.join(HOME, 'docs')).map((f) => path.join('docs', f));
  for (const page of pages) {
    const text = readText(path.join(HOME, page));
    const headings = new Set([...text.matchAll(/^#+ (.*)$/gm)].map((m) => slug(m[1])));
    for (const [, target] of text.matchAll(/\]\(#([^)]+)\)/g))
      assert.ok(headings.has(target), `${page}: #${target}`);
  }
});
