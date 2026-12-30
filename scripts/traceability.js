'use strict';
// Checks the traceability between the requirements in docs/testing.md and the tests: every requirement has a
// test, and every test names a requirement that exists. Prints the matrix.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(f, 'utf8');
const requirements = new Map(
  [...read(path.join(root, 'docs/testing.md')).matchAll(/^\|\s*(REQ-\d+)\s*\|\s*([^|]+?)\s*\|/gm)].map(
    (m) => [m[1], { text: m[2], component: 0, integration: 0, system: 0 }],
  ),
);
const problems = [];
let tests = 0;
for (const level of ['component', 'integration', 'system']) {
  const dir = path.join(root, 'test', level);
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')))
    for (const m of read(path.join(dir, file)).matchAll(/^\s*test\(\s*(['"`])(.*?)\1/gm)) {
      tests++;
      const ids = m[2].match(/REQ-\d+/g) || [];
      if (!ids.length) problems.push(`${level}/${file}: "${m[2]}" names no requirement`);
      for (const id of ids) {
        const r = requirements.get(id);
        if (r) r[level]++;
        else problems.push(`${level}/${file}: ${id} is not in docs/testing.md`);
      }
    }
}
for (const [id, r] of requirements)
  if (!r.component && !r.integration && !r.system) problems.push(`${id} has no test`);

console.log('| Requirement | Component | Integration | System |\n| --- | --- | --- | --- |');
for (const [id, r] of requirements)
  console.log(`| ${id} ${r.text} | ${r.component || ''} | ${r.integration || ''} | ${r.system || ''} |`);
console.log(`\n${requirements.size} requirements, ${tests} tests, ${problems.length} problems`);
problems.forEach((p) => console.error(p));
process.exitCode = problems.length ? 1 : 0;
