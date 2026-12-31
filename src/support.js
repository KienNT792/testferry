'use strict';
const fs = require('fs');
const path = require('path');
const { read, isFile, uniq, fail, write } = require('./util');
const { SECRET } = require('./project');
const { blankJava } = require('./java');
const { FRAMEWORK } = require('./library');
const { commonBase, protectedBranch } = require('./reference');
const pom = require('./pom');

// The Java part of a setup: the classes that the approved templates need, the settings of the test framework, and the
// changes of pom.xml. These have to fit the templates, so they come from the reference and are not invented. Only what
// is needed is taken, and nothing that exists here is replaced when both sides changed it.

const CONFIG =
  /(^|\/)(serenity\.(conf|properties)|junit-platform\.properties|cucumber\.properties|allure\.properties|logback[\w-]*\.xml|log4j2?[\w-]*\.(xml|properties))$|(^|\/)resources\/META-INF\/services\/[^/]+$/;
const SHARED =
  /\b(?:https?:\/\/|jdbc:\S*@)[^\s"']*|\b[\w-]*\b(?:sit|uat|stg|staging|preprod|prod)\d*[.-][\w.-]+/i;
const packageOf = (text) => (/^\s*package\s+([\w.]+)/m.exec(text) || ['', ''])[1];

// Classes that the templates name and that are not part of a framework or a library.
function templateClasses(pr) {
  const out = new Map();
  for (const o of pr.cfg.outputs || []) {
    const f = pr.k(o.template);
    if (!isFile(f) || !/\.java/.test(o.template)) continue;
    const text = read(f);
    const imports = [...text.matchAll(/^\s*import\s+(?:static\s+)?([a-z][\w.]*?)\.([A-Z]\w*)/gm)].map((m) => [
      m[2],
      `${m[1]}.${m[2]}`,
    ]);
    const own = new Map(imports);
    for (const m of text.matchAll(/\bextends\s+([A-Z]\w*)/g))
      if (!own.has(m[1])) own.set(m[1], `${packageOf(text)}.${m[1]}`);
    for (const [name, full] of own)
      if (!FRAMEWORK.test(full) && !pr.reach.library.get(full)) out.set(name, full.replace(/^\./, ''));
  }
  return out;
}
const missingClasses = (pr) => [...templateClasses(pr).keys()].filter((n) => !pr.tests.byName.has(n));

// What a Java file refers to: imported classes, and names that may lie in the same package.
function refersTo(text) {
  const { skel } = blankJava(text);
  const own = packageOf(text);
  const names = new Map(
    [...text.matchAll(/^\s*import\s+(?:static\s+)?([a-z][\w.]*?)\.([A-Z]\w*)/gm)].map((m) => [
      m[2],
      `${m[1]}.${m[2]}`,
    ]),
  );
  const open = [...text.matchAll(/^\s*import\s+([a-z][\w.]*)\.\*\s*;/gm)].map((m) => m[1]);
  const used = uniq(skel.replace(/^\s*(import|package)\b.*$/gm, '').match(/\b[A-Z]\w*/g) || []);
  return [
    ...[...names.values()].map((full) => ({ names: [full], sure: true })),
    // Perhaps of the same package or of an "import a.b.*". The first one that exists counts.
    ...used
      .filter((n) => !names.has(n))
      .map((n) => ({ names: [own, ...open].map((p) => (p ? `${p}.${n}` : n)), sure: false })),
  ];
}

function plan(pr, tree) {
  const base = commonBase(pr.repo, tree);
  const java = new Map(); // "a.b.Name" -> path in the reference
  for (const f of tree.list) {
    const m = /(?:^|\/)src\/[\w-]+\/java\/(.+)\.java$/.exec(f);
    if (m) java.set(m[1].replace(/\//g, '.'), f);
  }
  const out = { take: [], change: [], differ: [], unknown: [], pom: [], notes: [], tree };
  const here = (f) => (isFile(pr.p(f)) ? read(pr.p(f)) : null);
  const seen = new Set();
  const place = (f, why, text = tree.read(f)) => {
    if (seen.has(f)) return null;
    seen.add(f);
    const mine = here(f);
    const item = { file: f, why, text };
    if (mine === null) out.take.push(item);
    else if (mine !== text) {
      const old = base && base.has(f) ? base.read(f) : null;
      if (old === text) return text; // Only this branch changed it.
      out[old !== null && old === mine ? 'change' : 'differ'].push(item);
    }
    return text;
  };

  const queue = [...templateClasses(pr).values()].map((full) => [full, 'template']);
  const texts = [];
  while (queue.length) {
    const [full, why] = queue.shift();
    const f = java.get(full);
    if (!f) {
      const name = full.split('.').pop();
      if (why === 'template' && !pr.tests.byName.has(name)) out.unknown.push([full, why]);
      continue;
    }
    const text = place(f, why);
    if (text === null) continue;
    texts.push(text);
    const user = path.posix.basename(f, '.java');
    for (const { names, sure } of refersTo(text)) {
      const next = names.find((c) => java.has(c));
      if (next) queue.push([next, user]);
      else if (
        sure &&
        !FRAMEWORK.test(names[0]) &&
        !pr.tests.byName.has(names[0].split('.').pop()) &&
        !pr.reach.library.get(names[0])
      )
        out.unknown.push([names[0], user]);
    }
  }
  for (const f of tree.list) if (CONFIG.test(f) && !/(^|\/)src\/main\//.test(f)) place(f, 'test framework');
  // Other settings that the classes read by name.
  const named = uniq(
    texts.flatMap((t) =>
      [...t.matchAll(/"([\w./-]+\.(?:properties|ya?ml|conf|xml|json))"/g)].map((m) =>
        m[1].replace(/^\//, ''),
      ),
    ),
  );
  for (const n of named) {
    const f = tree.list.find((x) => x.endsWith(`/resources/${n}`));
    if (f) place(f, 'read by a class');
  }

  for (const f of tree.list.filter((x) => /(^|\/)pom\.xml$/.test(x) && !/(^|\/)(target|src)\//.test(x))) {
    const mine = here(f);
    if (mine === null) {
      out.notes.push(`${f} exists only in the reference. Is it a module that the tests need?`);
      continue;
    }
    if (!pom.parse(mine) || !pom.parse(tree.read(f))) {
      out.notes.push(`${f} cannot be read as XML`);
      continue;
    }
    const list = pom.changes(mine, tree.read(f), base && base.has(f) ? base.read(f) : '');
    if (list.length) out.pom.push({ file: f, list, mine });
  }
  if (tree.list.some((f) => /build\.gradle(\.kts)?$/.test(f)) && !out.pom.length)
    out.notes.push('Gradle: testferry does not change build.gradle. Compare it with the reference by hand');

  for (const x of [...out.take, ...out.change]) {
    const lines = x.text.split('\n');
    const at = (re) => lines.flatMap((l, i) => (re.test(l) && !/^\s*(\/\/|\*|#)/.test(l) ? [i + 1] : []));
    const secret = at(/(passw(or)?d|pwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?[^\s"'${;)]{3,}/i);
    if (secret.length || SECRET.some(([re]) => x.text.search(re) !== -1))
      out.notes.push(
        `${x.file} may contain a password or a key${secret.length ? ` (line ${secret.slice(0, 5).join(', ')})` : ''}`,
      );
    const address = at(SHARED).filter(
      (n) => !/localhost|127\.0\.0\.1|xmlns|schemaLocation|www\.w3\.org|apache\.org/.test(lines[n - 1]),
    );
    if (address.length)
      out.notes.push(
        `${x.file} has fixed addresses (line ${address.slice(0, 5).join(', ')}). A test must reach only its own release`,
      );
  }
  return out;
}

function show(p) {
  const row = (state, what, text) => console.log(`${state.padEnd(7)} ${what}${text ? `  (${text})` : ''}`);
  for (const x of p.take)
    row(
      'add',
      x.file,
      x.why === 'template'
        ? 'used by the templates'
        : x.why === 'test framework' || x.why === 'read by a class'
          ? x.why
          : `used by ${x.why}`,
    );
  for (const x of p.change) row('change', x.file, 'the reference changed it, this branch did not');
  for (const f of p.pom)
    for (const c of f.list.filter((x) => x.kind !== 'differ')) row(c.kind, `${f.file}: ${c.what} ${c.key}`);
  for (const x of p.differ) row('DIFFERS', x.file, 'compare it by hand');
  for (const f of p.pom)
    for (const c of f.list.filter((x) => x.kind === 'differ'))
      row('DIFFERS', `${f.file}: ${c.what} ${c.key}`, 'compare it by hand');
  for (const [name, why] of p.unknown)
    console.log(
      `WARN    ${name} is in neither the reference nor a library (${why === 'template' ? 'used by the templates' : `used by ${why}`})`,
    );
  for (const n of uniq(p.notes)) console.log(`WARN    ${n}`);
}
const size = (p) =>
  p.take.length + p.change.length + p.pom.flatMap((f) => f.list).filter((c) => c.kind !== 'differ').length;

function run(pr, tree, opt) {
  const p = plan(pr, tree);
  console.log(`Reference ${tree.name}, read only.\n`);
  show(p);
  const open =
    p.differ.length +
    p.unknown.length +
    p.pom.flatMap((f) => f.list).filter((c) => c.kind === 'differ').length;
  if (!size(p)) {
    console.log(
      `${open ? '' : 'Nothing is missing: '}the classes, settings and pom.xml ${open ? 'have no part that testferry can add' : 'fit the templates'}.`,
    );
    return open ? 1 : 0;
  }
  if (!opt.write) {
    console.log(
      `\nNothing written yet.\nNEXT user: check the list, then let the agent write it\nRUN  ${pr.cmd('stack code --write')}`,
    );
    return 0;
  }
  const on = protectedBranch(pr.repo);
  if (on && !opt.force) fail(`The test repository is on ${on}. Create a branch first, or use --force`);
  for (const x of [...p.take, ...p.change]) write(pr.p(x.file), x.text);
  for (const f of p.pom) {
    const list = f.list.filter((c) => c.kind !== 'differ');
    if (!list.length) continue;
    const crlf = fs.readFileSync(pr.p(f.file)).includes('\r\n');
    const text = pom.apply(f.mine, list);
    if (!pom.parse(text)) throw new Error(`pom.xml would be broken: ${f.file}`);
    write(pr.p(f.file), crlf ? text.replace(/\n/g, '\r\n') : text);
  }
  const { compile } = pr.cfg.commands || {};
  console.log(
    `\nWritten: ${p.take.length} files added, ${p.change.length} changed, ${p.pom.length} pom.xml edited. Check with: git diff\nNEXT agent: compile the test repository${compile && compile !== '?' ? `\nRUN  ${compile}` : ''}`,
  );
  return open ? 1 : 0;
}

module.exports = { missingClasses, plan, size, run };
