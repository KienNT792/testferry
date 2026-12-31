'use strict';

// Brings single changes into an existing pom.xml: missing or changed properties, dependencies and plugins. The rest of
// the file stays as it is, with its order, comments and spaces.

// The elements of an XML text with their places. Comments and CDATA are skipped.
function parse(text) {
  const root = { name: '', kids: [], open: 0, close: text.length };
  const stack = [root];
  const re =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  for (const m of text.matchAll(re)) {
    if (!m[2]) continue;
    const top = stack[stack.length - 1];
    if (m[1]) {
      if (top.name !== m[2]) return null;
      top.close = m.index;
      top.end = m.index + m[0].length;
      stack.pop();
      continue;
    }
    const node = { name: m[2], kids: [], start: m.index, open: m.index + m[0].length };
    top.kids.push(node);
    if (m[4]) Object.assign(node, { close: node.open, end: node.open, empty: true });
    else stack.push(node);
  }
  return stack.length === 1 ? root : null;
}
const find = (node, path) => path.reduce((n, k) => n && n.kids.find((x) => x.name === k), node);
const inner = (text, node) => (node ? text.slice(node.open, node.close).trim() : '');
const raw = (text, node) => text.slice(node.start, node.end);
const flat = (t) => t.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, '');

const byId = (text, n) => inner(text, find(n, ['id'])) || inner(text, find(n, ['url']));
const byArtifact = (text, n) => {
  const get = (k) => inner(text, find(n, [k]));
  return [get('groupId') || 'org.apache.maven.plugins', get('artifactId'), get('classifier'), get('type')]
    .filter(Boolean)
    .join(':');
};
const SECTIONS = [
  { path: ['properties'], what: 'property', key: (text, n) => n.name },
  { path: ['dependencyManagement', 'dependencies'], what: 'managed dependency', key: byArtifact },
  { path: ['dependencies'], what: 'dependency', key: byArtifact },
  { path: ['repositories'], what: 'repository', key: byId },
  { path: ['pluginRepositories'], what: 'plugin repository', key: byId },
  { path: ['build', 'pluginManagement', 'plugins'], what: 'managed plugin', key: byArtifact },
  { path: ['build', 'plugins'], what: 'plugin', key: byArtifact },
  {
    path: ['build', 'testResources'],
    what: 'test resource',
    key: (text, n) => inner(text, find(n, ['directory'])),
  },
  { path: ['profiles'], what: 'profile', key: byId },
];
function entries(text, section) {
  const root = text && parse(text);
  const node = root && find(root, ['project', ...section.path]);
  return new Map(node ? node.kids.map((n) => [section.key(text, n), raw(text, n)]) : []);
}

// What the reference changed. "base" is the file before these changes, or empty when it is not known.
//   add     missing here
//   change  the reference changed it, and here it is still as before
//   differ  both changed it, or nobody knows who did: a person has to decide
function changes(here, reference, base) {
  const out = [];
  for (const section of SECTIONS) {
    const [h, r, b] = [here, reference, base].map((t) => entries(t, section));
    for (const [key, text] of r) {
      const mine = h.get(key);
      const old = b.get(key);
      const item = { section, key, text, what: section.what };
      if (mine === undefined) {
        // It was there before and is gone here: somebody removed it on purpose.
        if (old === undefined) out.push({ ...item, kind: 'add' });
      } else if (flat(mine) !== flat(text)) {
        if (old !== undefined && flat(old) === flat(text)) continue; // Only this branch changed it.
        out.push({
          ...item,
          mine,
          kind: old !== undefined && flat(old) === flat(mine) ? 'change' : 'differ',
        });
      }
    }
  }
  return out;
}

// The spaces in front of a place, when nothing else stands there.
function indentAt(text, at) {
  const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
  return /^\s*$/.test(line) ? line : '';
}
const step = (text) => (/\n([ \t]+)<\w/.exec(text) || [null, '  '])[1];
// The lines of a block start with spaces of the other file. Only the first line lost them.
function shift(block, indent) {
  const lines = block.split('\n');
  const last = /^\s*/.exec(lines[lines.length - 1])[0];
  return lines
    .map((l, i) => (i ? indent + (l.startsWith(last) ? l.slice(last.length) : l.trimStart()) : l))
    .join('\n');
}
function insert(text, path, block) {
  const root = parse(text);
  let node = find(root, ['project']);
  const unit = step(text);
  for (let i = 0; i < path.length; i++) {
    const next = find(node, [path[i]]);
    if (next && !next.empty) {
      node = next;
      continue;
    }
    // The section does not exist. Write it with everything below.
    const indent = indentAt(text, node.start) + unit;
    const names = path.slice(i);
    const deep = indent + unit.repeat(names.length);
    const body = [
      ...names.map((n, k) => `${indent}${unit.repeat(k)}<${n}>`),
      deep + shift(block, deep),
      ...names.map(
        (n, k) => `${indent}${unit.repeat(names.length - 1 - k)}</${names[names.length - 1 - k]}>`,
      ),
    ].join('\n');
    if (next)
      return `${text.slice(0, next.start - indentAt(text, next.start).length)}${body}${text.slice(next.end)}`;
    return put(text, node, body);
  }
  const indent = node.kids.length
    ? indentAt(text, node.kids[0].start) || indentAt(text, node.start) + unit
    : indentAt(text, node.start) + unit;
  return put(text, node, indent + shift(block, indent));
}
function put(text, node, body) {
  const before = text.slice(0, node.close).replace(/[ \t]*$/, '');
  return `${before}${before.endsWith('\n') ? '' : '\n'}${body}\n${indentAt(text, node.start)}${text.slice(node.close)}`;
}
function apply(text, list) {
  let out = text;
  for (const c of list) {
    if (c.kind === 'add') out = insert(out, c.section.path, c.text);
    else if (c.kind === 'change') {
      const node = find(parse(out), ['project', ...c.section.path]).kids.find(
        (n) => c.section.key(out, n) === c.key,
      );
      out = out.slice(0, node.start) + shift(c.text, indentAt(out, node.start)) + out.slice(node.end);
    }
  }
  return out;
}

module.exports = { parse, changes, apply };
