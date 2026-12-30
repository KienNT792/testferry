'use strict';
// Runs the tests of one level or of all levels. Finds the files itself, because Node.js 18 and 20 do not
// understand glob patterns and the Windows shell does not expand them.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LEVELS = ['component', 'integration', 'system'];
const root = path.join(__dirname, '..', 'test');
const wanted = process.argv.slice(2);
const unknown = wanted.filter((l) => !LEVELS.includes(l));
if (unknown.length) {
  console.error(`Unknown test level: ${unknown.join(', ')}. Levels: ${LEVELS.join(', ')}`);
  process.exit(2);
}
const files = (wanted.length ? wanted : LEVELS).flatMap((level) =>
  fs
    .readdirSync(path.join(root, level))
    .filter((f) => f.endsWith('.test.js'))
    .sort()
    .map((f) => path.join(root, level, f)),
);
const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files], { stdio: 'inherit' });
process.exitCode = r.status === null ? 1 : r.status;
