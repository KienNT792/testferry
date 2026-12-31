'use strict';
const { read, isFile } = require('./util');
const { FRAMEWORK } = require('./library');

const packageOf = (text) => (/^\s*package\s+([\w.]+)/m.exec(text) || ['', ''])[1];
// Classes that the templates use, but that neither the test repository nor a library has.
function missingClasses(pr) {
  const out = new Set();
  for (const o of pr.cfg.outputs || []) {
    const f = pr.k(o.template);
    if (!isFile(f) || !/\.java/.test(o.template)) continue;
    const text = read(f);
    const used = new Map(
      [...text.matchAll(/^\s*import\s+(?:static\s+)?([a-z][\w.]*?)\.([A-Z]\w*)/gm)].map((m) => [
        m[2],
        `${m[1]}.${m[2]}`,
      ]),
    );
    for (const m of text.matchAll(/\bextends\s+([A-Z]\w*)/g))
      if (!used.has(m[1])) used.set(m[1], `${packageOf(text)}.${m[1]}`);
    for (const [name, full] of used)
      if (!FRAMEWORK.test(full) && !pr.tests.byName.has(name) && !pr.reach.library.get(full)) out.add(name);
  }
  return [...out];
}
module.exports = { missingClasses };
