'use strict';
const { annotation, baseType } = require('./java');
const { parameters, members, jsonName, errors } = require('./shape');

// Derives test conditions from the code with the black-box and white-box techniques of the ISTQB
// Foundation Level syllabus: equivalence partitioning (EP), boundary value analysis with two values (BVA),
// branch testing (BR) and error guessing (EG). The ids stay the same as long as the rule in the code does.
const TECHNIQUES = {
  EP: 'equivalence partitioning',
  BVA: 'boundary value analysis',
  BR: 'branch testing',
  EG: 'error guessing',
};
const number = (args, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*"?(-?[\\d._]+)`).exec(args);
  return m ? Number(m[1].replace(/_/g, '')) : null;
};
const value = (args) => {
  const m = /^\s*(?:value\s*=\s*)?"?(-?[\d._]+)/.exec(args);
  return m ? Number(m[1].replace(/_/g, '')) : number(args, 'value');
};
const near = (n, by) => Number((n + by).toFixed(6));

// The name that a client uses for a parameter: @RequestHeader("X-User") String user -> X-User.
function requestName(p) {
  for (const a of p.annotations)
    for (const kind of ['PathVariable', 'RequestParam', 'RequestHeader']) {
      const m = /^\s*(?:(?:value|name)\s*=\s*)?"([^"]+)"/.exec(annotation(a, kind) || '');
      if (m) return m[1];
    }
  return p.name;
}

// Conditions of one field: [technique, value, valid].
function fieldConditions(field, java) {
  const out = [];
  const get = (name) => {
    for (const a of field.annotations) {
      const args = annotation(a, name);
      if (args !== null) return args;
    }
    return null;
  };
  const type = baseType(field.type);
  const required = ['NotNull', 'NotBlank', 'NotEmpty'].find((a) => get(a) !== null);
  if (required) out.push(['EP', 'missing', false]);
  if (get('NotBlank') !== null) out.push(['EP', 'only spaces', false]);
  if (get('NotEmpty') !== null) out.push(['EP', 'empty', false]);
  const size = get('Size');
  if (size !== null) {
    const unit = /String|CharSequence/.test(type) ? 'characters' : 'items';
    const min = number(size, 'min');
    const max = number(size, 'max');
    if (min !== null && min > 0)
      out.push(['BVA', `${min - 1} ${unit}`, false], ['BVA', `${min} ${unit}`, true]);
    if (max !== null) out.push(['BVA', `${max} ${unit}`, true], ['BVA', `${max + 1} ${unit}`, false]);
  }
  const step = /BigDecimal|Double|Float|double|float/.test(type) ? 0.01 : 1;
  for (const [name, side] of [
    ['Min', -1],
    ['DecimalMin', -1],
    ['Max', 1],
    ['DecimalMax', 1],
  ]) {
    const args = get(name);
    const limit = args === null ? null : value(args);
    if (limit === null) continue;
    const open = /\binclusive\s*=\s*false/.test(args);
    out.push(['BVA', String(limit), !open]);
    out.push(['BVA', String(near(limit, open ? -side * step : side * step)), open]);
  }
  if (get('Positive') !== null) out.push(['BVA', '0', false], ['BVA', String(step), true]);
  if (get('PositiveOrZero') !== null) out.push(['BVA', String(-step), false], ['BVA', '0', true]);
  if (get('Pattern') !== null)
    out.push(['EP', 'matches the pattern', true], ['EP', 'breaks the pattern', false]);
  if (get('Email') !== null) out.push(['EP', 'not an e-mail address', false]);
  const t = java.byName.get(type);
  if (t && t.kind === 'enum') {
    const names = t.level.split(';')[0].match(/\b[A-Z][A-Z\d_]*\b/g) || [];
    names.slice(0, 12).forEach((n) => out.push(['EP', n, true]));
    out.push(['EP', 'unknown value', false]);
  }
  return out;
}

function bodyConditions(java, typeName, prefix = '', depth = 0, seen = []) {
  const t = java.byName.get(baseType(typeName));
  if (!t || depth > 2 || seen.includes(t.name) || !['class', 'record'].includes(t.kind)) return [];
  return members(java, t).flatMap((f) => {
    const name = `${prefix}${jsonName(java, t, f)}`;
    const own = fieldConditions(f, java).map(([technique, v, valid]) => ({
      technique,
      item: name,
      value: v,
      valid,
    }));
    // Bean Validation looks into a nested object only when the field has @Valid.
    if (!f.annotations.some((a) => /@Valid\b/.test(a)) && !/<\s*@Valid\b/.test(f.type)) return own;
    const list = /^(List|Set|Collection)\s*<\s*(?:@Valid\s+)?([\w.]+)/.exec(f.type);
    const inner = list ? list[2] : f.type;
    return own.concat(
      bodyConditions(java, inner, `${name}${list ? '[]' : ''}.`, depth + 1, seen.concat(t.name)),
    );
  });
}

// All test conditions of an endpoint, and problems that the code itself shows.
function design(java, endpoint, trace) {
  const list = [];
  const warnings = [];
  const params = parameters(endpoint.signature || endpoint.method);
  for (const p of params) {
    const item = requestName(p);
    const has = (a) => p.annotations.some((x) => new RegExp(`@${a}\\b`).test(x));
    if (has('RequestBody')) {
      const found = bodyConditions(java, p.type);
      // Jackson rejects unknown enum values even without Bean Validation.
      const active = has('Valid') || has('Validated');
      const always = (c) => c.valid || c.value === 'unknown value';
      list.push(...(active ? found : found.filter(always)));
      if (!active && !found.every(always))
        warnings.push(
          `${p.name} has validation rules but no @Valid, so the service does not check them. The invalid conditions of these rules are left out.`,
        );
      list.push({ technique: 'EP', item: 'body', value: 'not valid JSON', valid: false });
    } else if (has('PathVariable')) {
      list.push({ technique: 'EP', item, value: 'existing', valid: true });
      list.push({ technique: 'EP', item, value: 'not existing', valid: false });
      if (/^(Long|long|Integer|int|UUID|BigDecimal|LocalDate)$/.test(p.type))
        list.push({ technique: 'EP', item, value: `not a ${p.type}`, valid: false });
    } else if (has('RequestParam') || has('RequestHeader')) {
      const optional = p.annotations.some((a) => /required\s*=\s*false|defaultValue/.test(a));
      if (!optional && !/^Optional\b/.test(p.type))
        list.push({ technique: 'EP', item, value: 'missing', valid: false });
      list.push(
        ...fieldConditions(p, java).map(([technique, v, valid]) => ({
          technique,
          item,
          value: v,
          valid,
        })),
      );
    }
  }
  for (const e of errors(java, trace.methods))
    list.push({
      technique: 'BR',
      item: e.at,
      value: e.name,
      valid: false,
      status: e.status,
      when: e.when,
    });
  for (const d of trace.downstream)
    list.push({
      technique: 'EG',
      item: d.client,
      value: 'the called service fails or times out',
      valid: false,
    });
  const id = (c) => `${c.technique}:${c.item}:${c.value}`.replace(/\s+/g, ' ');
  // The same exception can be thrown at several places of one method: the later ones get a number.
  const seen = new Map();
  const conditions = [];
  for (const c of list) {
    const key = id(c);
    const places = seen.get(key) || [];
    if (places.includes(c.when)) continue;
    seen.set(key, places.concat([c.when]));
    conditions.push({ id: places.length ? `${key}#${places.length + 1}` : key, ...c });
  }
  return { conditions, warnings };
}

// Conditions that no case covers and no note explains.
function uncovered(conditions, spec) {
  const covered = new Set(spec.cases.flatMap((c) => [].concat(c.covers || [])));
  const skipped = spec.skipped || {};
  return conditions.filter((c) => !covered.has(c.id) && !skipped[c.id]);
}

module.exports = { TECHNIQUES, fieldConditions, bodyConditions, design, uncovered };
