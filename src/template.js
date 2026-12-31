'use strict';
const { fail } = require('./util');

// {{a.b}} value | {{csv a}} {{json a}} {{java a}} {{xml a}} escaped | {{#list}}..{{/list}} loop or if | {{^x}}..{{/x}} if empty
// Inside a loop: {{.}} item, {{@index}} from 1, {{@last}} true for the last item.
const FILTERS = {
  csv: (v) => {
    const s = str(v);
    return /[",;\n\r|]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  },
  json: (v) => JSON.stringify(v === undefined ? null : v),
  pretty: (v) => JSON.stringify(v === undefined ? null : v, null, 2),
  java: (v) => str(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, ''),
  xml: (v) =>
    str(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
};
const str = (v) =>
  v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
function parseTemplate(t, name) {
  t = t.replace(/^[ \t]*(\{\{[#^/][^}]+\}\})[ \t]*\n/gm, '$1');
  const root = [];
  const stack = [{ kids: root }];
  let i = 0;
  for (const m of t.matchAll(/\{\{\s*([#^/]?)\s*([^}]+?)\s*\}\}/g)) {
    const top = stack[stack.length - 1];
    if (m.index > i) top.kids.push(t.slice(i, m.index));
    i = m.index + m[0].length;
    if (m[1] === '/') {
      if (top.key !== m[2])
        fail(`${name}: {{/${m[2]}}} does not close {{${top.type || ''}${top.key || ''}}}`);
      stack.pop();
    } else if (m[1]) {
      const n = { type: m[1], key: m[2], kids: [] };
      top.kids.push(n);
      stack.push(n);
    } else {
      const p = m[2].split(/\s+/);
      if (p.length > 1 && !FILTERS[p[0]]) fail(`${name}: unknown filter "${p[0]}"`);
      top.kids.push({ type: 'v', filter: p.length > 1 ? p[0] : null, key: p[p.length - 1] });
    }
  }
  if (stack.length > 1) fail(`${name}: {{#${stack[stack.length - 1].key}}} is not closed`);
  if (i < t.length) root.push(t.slice(i));
  return root;
}
function lookup(stack, key) {
  if (key === '.') return stack[stack.length - 1].self;
  const parts = key.split('.');
  for (let i = stack.length - 1; i >= 0; i--) {
    const c = stack[i].ctx;
    if (c && typeof c === 'object' && parts[0] in c) {
      let v = c;
      for (const p of parts) v = v === null || v === undefined ? undefined : v[p];
      return v;
    }
  }
  return undefined;
}
function renderNodes(nodes, stack, name) {
  return nodes
    .map((n) => {
      if (typeof n === 'string') return n;
      const v = lookup(stack, n.key);
      if (n.type === 'v') {
        if (v === undefined) fail(`${name}: no value for {{${n.key}}}`);
        return n.filter ? FILTERS[n.filter](v) : str(v);
      }
      const empty =
        v === undefined || v === null || v === false || v === '' || (Array.isArray(v) && !v.length);
      if (n.type === '^') return empty ? renderNodes(n.kids, stack, name) : '';
      if (empty) return '';
      if (!Array.isArray(v)) return renderNodes(n.kids, stack.concat({ ctx: v, self: v }), name);
      return v
        .map((x, i) =>
          renderNodes(
            n.kids,
            stack.concat({
              ctx: {
                ...(x && typeof x === 'object' && !Array.isArray(x)
                  ? x
                  : Array.isArray(x)
                    ? Object.assign({}, x)
                    : {}),
                '@index': i + 1,
                '@first': i === 0,
                '@last': i === v.length - 1,
              },
              self: x,
            }),
            name,
          ),
        )
        .join('');
    })
    .join('');
}
const render = (t, ctx, name) =>
  renderNodes(
    parseTemplate(t, name),
    [].concat(ctx).map((c) => ({ ctx: c, self: c })),
    name,
  );

module.exports = { str, parseTemplate, render };
