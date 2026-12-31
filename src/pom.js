'use strict';

// Adds single elements to an existing pom.xml. The rest of the file stays as it is, with its order, comments and spaces.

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
module.exports = { parse, insert };
