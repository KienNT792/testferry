'use strict';
const fs = require('fs');
const { fail, write } = require('./util');
const { objName, PLSQL, verdict } = require('./sql');
const { table, PROGRAM, routineObject } = require('./seed');

const schemaCommands = {
  schema(pr, args, opt) {
    const [sub, name] = args;
    if (sub === 'show' && name) {
      const o =
        routineObject(opt.db ? pr.db : pr.init, name.toUpperCase()) ||
        fail(`${name} is not in the ${opt.db ? 'DB repository' : 'init schema'}`);
      console.log(`-- ${o.kind} ${pr.rel(o.file)}:${o.line}\n${o.text}`);
      return 0;
    }
    if (sub === 'audit') {
      const rows = pr.init.objects
        .filter((o) => PROGRAM.test(o.kind) || o.kind === 'VIEW')
        .map((o) => ({ o, v: verdict(o, pr.db) }));
      const cols = [];
      for (const t of pr.init.objects.filter((o) => o.kind === 'TABLE' && o.columns.length)) {
        const d = pr.db.table(t.name);
        if (!d) {
          cols.push([t.name, 'not in the DB repository']);
          continue;
        }
        const a = t.columns.map((c) => c.name);
        const b = d.columns.map((c) => c.name);
        const m = b.filter((c) => !a.includes(c));
        const x = a.filter((c) => !b.includes(c));
        if (b.length && m.length + x.length)
          cols.push([
            t.name,
            [m.length && `missing columns: ${m.join(', ')}`, x.length && `extra columns: ${x.join(', ')}`]
              .filter(Boolean)
              .join('; '),
          ]);
      }
      const sf = pr.k('work/schema-audit.md');
      const f = pr.rel(sf);
      write(
        sf,
        `# Init schema compared with the DB repository\n\n## Routines and views\n\n${table(
          ['Name', 'Kind', 'Line', 'Result'],
          rows.filter((r) => r.v !== 'SAME').map((r) => [r.o.name, r.o.kind, r.o.line, r.v]),
        )}\n\nFAKE? = uses no table, so it may return fixed values.\n\n## Tables\n\n${table(['Table', 'Difference'], cols)}\n`,
      );
      const c = {};
      rows.forEach((r) => {
        c[r.v] = (c[r.v] || 0) + 1;
      });
      console.log(
        `Routines and views: ${
          Object.entries(c)
            .map(([k, v]) => `${v} ${k}`)
            .join(', ') || 'none'
        }\nTables that differ: ${cols.length}\nReport: ${f}`,
      );
      return 0;
    }
    if (sub === 'add' && name) {
      const names = name.split(',').map((x) => x.trim().toUpperCase());
      const add = [];
      for (const n of names) {
        const last = objName(n);
        if (routineObject(pr.init, n)) {
          console.log(`skip ${n}: already in the init schema`);
          continue;
        }
        const o = routineObject(pr.db, n) || fail(`${n} is not in the DB repository`);
        const l = pr.db.map
          .get(o.name)
          .filter((x) => x.kind === o.kind || (/^PACKAGE/.test(o.kind) && /^PACKAGE/.test(x.kind)));
        const by = new Map(l.map((x) => [x.kind, x]));
        [...by.values()].sort((a, b) => a.kind.length - b.kind.length).forEach((x) => add.push(x));
        if (l.length > by.size)
          console.log(
            `note ${last}: ${l.length} definitions in the DB repository, using ${pr.rel(o.file)}:${o.line}`,
          );
        if (o.kind === 'TABLE' && (o.fks.length || o.columns.length))
          o.fks.forEach((f) => {
            if (!pr.init.table(f.table) && !names.includes(f.table))
              console.log(`note ${n}: parent table ${f.table} is missing too`);
          });
      }
      if (!add.length) return 0;
      const text = add.map((o) => (PLSQL.test(o.kind) ? `${o.text}\n/\n` : `${o.text};\n`)).join('\n');
      if (!opt.write) {
        console.log(
          `${text}\nNothing written. Add --write to append this to ${pr.cfg.initSchema}. ALTER TABLE changes are not included.`,
        );
        return 0;
      }
      const f = pr.need('initSchema');
      const buf = fs.readFileSync(f);
      const crlf = buf.includes('\r\n');
      const t = `${buf.length && buf[buf.length - 1] !== 10 ? '\n' : ''}\n${text}`;
      fs.appendFileSync(f, crlf ? t.replace(/\n/g, '\r\n') : t);
      console.log(`Added to ${pr.cfg.initSchema}: ${add.map((o) => `${o.kind} ${o.name}`).join(', ')}`);
      return 0;
    }
    return fail('Usage: testferry schema show <name> [--db] | audit | add <name,name> [--write]');
  },
};

module.exports = { schemaCommands };
