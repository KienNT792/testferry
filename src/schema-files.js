'use strict';
const fs = require('fs');
const path = require('path');
const { PLACEHOLDER, posix, read, isFile, fail, write, walk } = require('./util');
const { blankSql, PLSQL } = require('./sql');
const { WS } = require('./paths');
const { json } = require('./project');

// The init schema is one SQL file, or a folder with one file for each object. A folder has the file init.sql, which
// starts all others in an order that works. This is the only place that writes to either of them.

const FOLDER = 'db/schema';
const MASTER = 'init.sql';
const GRANTS = 'grants.sql';
const PLACE = {
  TYPE: '10-types',
  SEQUENCE: '20-sequences',
  TABLE: '30-tables',
  'FOREIGN KEY': '40-foreign-keys',
  SYNONYM: '50-synonyms',
  VIEW: '60-views',
  PACKAGE: '70-routines',
  FUNCTION: '70-routines',
  PROCEDURE: '70-routines',
  'PACKAGE BODY': '80-bodies',
  'TYPE BODY': '80-bodies',
  TRIGGER: '90-triggers',
};
const POSTGRES_PLACE = { ...PLACE, DOMAIN: '10-types', FUNCTION: '25-routines', PROCEDURE: '70-routines' };
// "place" is set when the order depends on more than the kind.
const placeOf = (o) => o.place || (o.postgres ? POSTGRES_PLACE : PLACE)[o.kind] || '35-others';
// The end of a statement must not become a part of a comment in its last line.
const statement = (o) => {
  const text = o.text.trim();
  if (!o.postgres && PLSQL.test(o.kind)) return `${text}\n/\n`;
  return `${text}${text.split('\n').pop().includes('--') ? '\n' : ''};\n`;
};
const fileOf = (o) => `${placeOf(o)}/${o.name}.sql`;

// Files that mention the object of another file in the same folder come after it.
function sorted(dir, list) {
  const nameOf = (f) => path.posix.basename(f, '.sql').split('.').pop().toUpperCase();
  const words = new Map(
    list.map((f) => [
      f,
      new Set(
        blankSql(read(path.join(dir, f)))
          .toUpperCase()
          .match(/[\w$#]+/g) || [],
      ),
    ]),
  );
  const out = [];
  const seen = new Set();
  const visit = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const g of list)
      if (g !== f && path.posix.dirname(g) === path.posix.dirname(f) && words.get(f).has(nameOf(g))) visit(g);
    out.push(f);
  };
  list.forEach(visit);
  return out;
}
// psql checks the body of a function when it is created, but the tables may come later.
const POSTGRES_HEAD = 'SET client_min_messages = warning;\nSET check_function_bodies = false;\n';
function writeMaster(dir, postgres) {
  const list = walk(dir, ['.sql'])
    .map((f) => posix(path.relative(dir, f)))
    .filter((f) => ![MASTER, GRANTS].includes(f))
    .sort((a, b) => (a < b ? -1 : 1));
  write(
    path.join(dir, MASTER),
    `-- Written by testferry. Starts all files of this folder in the right order. Put own files next to them, they are found.\n${postgres ? POSTGRES_HEAD : ''}${sorted(
      dir,
      list,
    )
      .map((f) => (postgres ? `\\ir '${f}'\n` : `@@${f}\n`))
      .join('')}`,
  );
}

// Where the init schema of a project is. A project without one gets a new folder.
function target(pr) {
  const value = pr.cfg.initSchema;
  if (!value || value === PLACEHOLDER) return { dir: pr.p(FOLDER), rel: FOLDER, fresh: true };
  if (![pr.repo, WS].some((b) => fs.existsSync(path.resolve(b, value))))
    fail(
      `"initSchema" names ${value}, which this branch does not have. Set "initSchema": "?" in ${pr.conf}. Then schema pull creates ${FOLDER}`,
    );
  const f = pr.need('initSchema');
  if (isFile(f)) return { file: f, rel: value };
  if (!isFile(path.join(f, MASTER)) && walk(f, ['.sql']).length)
    fail(`${value} has no ${MASTER}, so testferry does not know the order of its files`);
  return { dir: f, rel: value };
}
// Adds objects: { kind, name, text }. Existing files stay, unless "replace" is set.
function addObjects(pr, list, { replace = false, grants = [] } = {}) {
  const t = target(pr);
  const postgres = pr.dialect.key === 'postgres';
  const order = list
    .map((o) => ({ ...o, postgres }))
    .sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : placeOf(a) > placeOf(b) ? 1 : 0));
  const out = { ...t, added: [], kept: [] };
  if (t.file) {
    if (replace) fail(`${t.rel} is one file. Replace the object there by hand, or use a folder`);
    const buf = fs.readFileSync(t.file);
    const crlf = buf.includes('\r\n');
    const text = `${buf.length && buf[buf.length - 1] !== 10 ? '\n' : ''}\n${order.map(statement).join('\n')}`;
    fs.appendFileSync(t.file, crlf ? text.replace(/\n/g, '\r\n') : text);
    out.added = order.map((o) => `${o.kind} ${o.name}`);
    return out;
  }
  for (const o of order) {
    const f = path.join(t.dir, fileOf(o));
    if (isFile(f) && !replace) {
      if (read(f) !== statement(o)) out.kept.push(fileOf(o));
      continue;
    }
    write(f, statement(o));
    out.added.push(`${o.kind} ${o.name}`);
  }
  if (grants.length) {
    const f = path.join(t.dir, GRANTS);
    const old = isFile(f)
      ? read(f).split('\n').filter(Boolean)
      : ['-- Rights for the temporary database. An administrator runs this file first.'];
    write(f, `${[...old, ...grants.filter((g) => !old.includes(g))].join('\n')}\n`);
  }
  writeMaster(t.dir, postgres);
  if (t.fresh) {
    const own = json(pr.k('config.json'));
    write(pr.k('config.json'), `${JSON.stringify({ ...own, initSchema: t.rel }, null, 2)}\n`);
    pr.cfg.initSchema = t.rel;
    delete pr._init;
  }
  return out;
}

module.exports = { FOLDER, MASTER, GRANTS, statement, sorted, target, addObjects };
