'use strict';

// Reads compiled Java classes: which texts, fields and methods each method uses, in the order of the code. That is
// enough to find the address that a test helper calls and the values that a matcher compares.

// Length of the operands of each instruction. tableswitch, lookupswitch and wide are special.
const SIZE = new Uint8Array(256);
const set = (n, ...codes) => codes.forEach((c) => (SIZE[c] = n));
set(1, 0x10, 0x12, 0x15, 0x16, 0x17, 0x18, 0x19, 0x36, 0x37, 0x38, 0x39, 0x3a, 0xa9, 0xbc);
set(2, 0x11, 0x13, 0x14, 0x84, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xbb, 0xbd, 0xc0, 0xc1, 0xc6, 0xc7);
for (let c = 0x99; c <= 0xa8; c++) SIZE[c] = 2;
set(3, 0xc5);
set(4, 0xb9, 0xba, 0xc8, 0xc9);

function readPool(b) {
  const pool = [null];
  let at = 10;
  const count = b.readUInt16BE(8);
  for (let i = 1; i < count; i++) {
    const tag = b[at];
    const u2 = (o) => b.readUInt16BE(at + o);
    if (tag === 1) {
      const n = u2(1);
      pool[i] = { tag, text: b.toString('utf8', at + 3, at + 3 + n) };
      at += 3 + n;
    } else if (tag === 3 || tag === 4) {
      pool[i] = { tag, value: tag === 3 ? b.readInt32BE(at + 1) : b.readFloatBE(at + 1) };
      at += 5;
    } else if (tag === 5 || tag === 6) {
      pool[i] = { tag, value: tag === 5 ? Number(b.readBigInt64BE(at + 1)) : b.readDoubleBE(at + 1) };
      at += 9;
      i++; // Takes two places.
    } else if ([7, 8, 16, 19, 20].includes(tag)) {
      pool[i] = { tag, a: u2(1) };
      at += 3;
    } else if (tag === 15) {
      pool[i] = { tag, kind: b[at + 1], a: u2(2) };
      at += 4;
    } else if ([9, 10, 11, 12, 17, 18].includes(tag)) {
      pool[i] = { tag, a: u2(1), b: u2(3) };
      at += 5;
    } else throw new Error(`unknown constant ${tag}`);
  }
  return { pool, at };
}
const dots = (n) => n.replace(/\//g, '.');

function readClass(b) {
  if (b.length < 10 || b.readUInt32BE(0) !== 0xcafebabe) throw new Error('not a class');
  const { pool, at: start } = readPool(b);
  const text = (i) => (pool[i] ? pool[i].text : '');
  const className = (i) => (pool[i] ? dots(text(pool[i].a)) : '');
  const member = (i) => {
    const { a, b: nt } = pool[i];
    return { cls: className(a), name: text(pool[nt].a), type: text(pool[nt].b) };
  };
  let at = start;
  const u2 = () => {
    at += 2;
    return b.readUInt16BE(at - 2);
  };
  u2(); // access
  const name = className(u2());
  const parent = className(u2());
  const interfaces = Array.from({ length: u2() }, () => className(u2()));
  const attributes = () =>
    Array.from({ length: u2() }, () => {
      const key = text(u2());
      const size = b.readUInt32BE(at);
      at += 4 + size;
      return { key, at: at - size, size };
    });
  const members = () =>
    Array.from({ length: u2() }, () => {
      u2();
      return { name: text(u2()), type: text(u2()), attributes: attributes() };
    });
  const fields = members();
  const methods = members();
  const own = attributes();

  const bootstrap = [];
  const boot = own.find((a) => a.key === 'BootstrapMethods');
  if (boot) {
    let p = boot.at + 2;
    for (let n = b.readUInt16BE(boot.at); n > 0; n--) {
      const size = b.readUInt16BE(p + 2);
      bootstrap.push(Array.from({ length: size }, (_, i) => b.readUInt16BE(p + 4 + 2 * i)));
      p += 4 + 2 * size;
    }
  }
  const constant = (i) => {
    const c = pool[i];
    if (!c) return null;
    if (c.tag === 8) return { op: 'text', value: text(c.a) };
    if (c.tag === 7) return { op: 'class', cls: dots(text(c.a)) };
    if (c.value !== undefined) return { op: 'number', value: c.value };
    return null;
  };
  // The code of one method as a list of what it uses.
  function steps(code) {
    const out = [];
    const add = (x) => x && out.push(x);
    const first = code.at + 8;
    const last = first + b.readUInt32BE(code.at + 4);
    for (let p = first; p < last;) {
      const op = b[p];
      if (op === 0xaa || op === 0xab) {
        const q = p + 1 + ((4 - ((p + 1 - first) % 4)) % 4);
        const n = b.readInt32BE(q + 4);
        p = op === 0xaa ? q + 12 + 4 * (b.readInt32BE(q + 8) - n + 1) : q + 8 + 8 * n;
        add({ op: 'branch' });
        continue;
      }
      if (op === 0xc4) {
        p += b[p + 1] === 0x84 ? 6 : 4;
        continue;
      }
      if (op === 0x12) add(constant(b[p + 1]));
      else if (op === 0x13 || op === 0x14) add(constant(b.readUInt16BE(p + 1)));
      else if (op >= 0x02 && op <= 0x08) add({ op: 'number', value: op - 3 });
      else if (op === 0x10) add({ op: 'number', value: b.readInt8(p + 1) });
      else if (op === 0x11) add({ op: 'number', value: b.readInt16BE(p + 1) });
      else if (op >= 0xb2 && op <= 0xb5)
        add({ op: op % 2 ? 'set' : 'get', ...member(b.readUInt16BE(p + 1)) });
      else if (op >= 0xb6 && op <= 0xb9) add({ op: 'call', ...member(b.readUInt16BE(p + 1)) });
      else if (op === 0xbb) add({ op: 'new', cls: className(b.readUInt16BE(p + 1)) });
      else if (op === 0xba) {
        const d = pool[b.readUInt16BE(p + 1)];
        for (const i of bootstrap[d.a] || []) {
          const c = pool[i];
          // The text of a joined string has a mark for each value.
          if (c && c.tag === 8)
            add({ op: 'text', value: text(c.a).split(String.fromCharCode(1)).join('{x}') });
          else if (c && c.tag === 15 && pool[c.a].tag !== 9) add({ op: 'call', ...member(c.a) });
        }
      } else if ((op >= 0x99 && op <= 0xa6) || op === 0xc6 || op === 0xc7) add({ op: 'branch' });
      p += 1 + SIZE[op];
    }
    return out;
  }
  const list = methods.map((m) => {
    const code = m.attributes.find((a) => a.key === 'Code');
    return { name: m.name, type: m.type, steps: code ? steps(code) : [] };
  });

  // Texts that go into a field belong to the field, not to the method that sets it. An enum constant gets all texts
  // of its constructor.
  const values = new Map();
  const put = (field, tokens) => {
    const known = values.get(field) || [];
    values.set(field, [
      ...known,
      ...tokens.filter((t) => !known.some((k) => JSON.stringify(k) === JSON.stringify(t))),
    ]);
  };
  for (const f of fields) {
    const c = f.attributes.find((a) => a.key === 'ConstantValue');
    const v = c && constant(b.readUInt16BE(c.at));
    if (v && v.op === 'text') put(f.name, [v]);
  }
  for (const m of list.filter((x) => /^<(cl)?init>$/.test(x.name))) {
    let open = [];
    const rest = [];
    for (const s of m.steps) {
      if (s.op === 'set' && s.cls === name) {
        put(
          s.name,
          open.filter((x) => x.op === 'text' || x.op === 'get'),
        );
        rest.push(...open.filter((x) => x.op !== 'text'));
        open = [];
      } else open.push(s);
    }
    m.steps = [...rest, ...open];
  }
  return { name, parent, interfaces, fields: values, methods: list };
}

const short = (n) => n.split('.').pop();
// "(Ljava/lang/String;I)V" -> "String, int"
const TYPES = {
  B: 'byte',
  C: 'char',
  D: 'double',
  F: 'float',
  I: 'int',
  J: 'long',
  S: 'short',
  Z: 'boolean',
};
const parameters = (type) =>
  [...type.slice(1, type.lastIndexOf(')')).matchAll(/(\[*)(?:L([^;]+);|([BCDFIJSZ]))/g)]
    .map((m) => `${m[2] ? short(dots(m[2])) : TYPES[m[3]]}${'[]'.repeat(m[1].length)}`)
    .join(', ');
// A class as short text for people and agents. It is not Java code.
function listing(c) {
  const out = [
    `class ${c.name}${c.parent && c.parent !== 'java.lang.Object' ? ` extends ${short(c.parent)}` : ''}${c.interfaces.length ? ` implements ${c.interfaces.map(short).join(', ')}` : ''}`,
  ];
  const line = (s) =>
    s.op === 'text'
      ? JSON.stringify(s.value)
      : s.op === 'number'
        ? String(s.value)
        : s.op === 'get' || s.op === 'set'
          ? `${s.op === 'set' ? 'sets ' : ''}${short(s.cls)}.${s.name}`
          : s.op === 'call'
            ? s.name === '<init>'
              ? ''
              : `${short(s.cls)}.${s.name}(${parameters(s.type)})`
            : s.op === 'branch'
              ? 'if'
              : `${s.op} ${short(s.cls)}`;
  for (const [f, tokens] of c.fields)
    if (tokens.length) out.push(`  field ${f}: ${tokens.map(line).join(' ')}`);
  for (const m of c.methods) {
    const l = m.steps.map(line).filter(Boolean);
    if (l.length) out.push(`  ${m.name}(${parameters(m.type)})`, ...l.map((x) => `    ${x}`));
  }
  return `${out.join('\n')}\n`;
}

module.exports = { readClass, listing };
