'use strict';
const { read, uniq, fail, write, walk } = require('./util');
const { trace } = require('./trace');
const { mcpEntries } = require('./dbquery');
const { otherDatabases } = require('./datasources');
const { connect } = require('./mcp');
const { Catalog } = require('./catalog');
const { PgCatalog } = require('./pg-catalog');
const { Pull } = require('./pull-oracle');
const { PgPull, OPTIONAL } = require('./pg-pull');
const { table, routineObject } = require('./seed');
const { target, addObjects } = require('./schema-files');
const { protectedBranch } = require('./reference');

// The command "schema pull": finds out which tables and routines the service needs from a shared database, follows
// their dependencies, and writes them as files for the temporary database of the tests.

// Names of tables, routines and sequences in the code of the service.
function neededNames(pr) {
  const out = new Map();
  const add = (n, why) => out.has(n) || out.set(n, why);
  for (const e of pr.endpoints) {
    const t = trace(pr.java, e.method);
    for (const n of [...t.tables, ...t.related, ...t.routines]) add(n.toUpperCase(), `${e.verb} ${e.path}`);
  }
  const texts = [...pr.java.types.map((t) => t.code), ...walk(pr.need('service'), ['.xml']).map(read)];
  for (const text of texts) {
    for (const m of text.matchAll(/\b([A-Za-z][\w$#]*)\.NEXTVAL\b/gi))
      add(m[1].toUpperCase(), 'sequence in the code');
    for (const m of text.matchAll(/sequenceName\s*=\s*"(?:\w+\.)?([\w$#]+)"/g))
      add(m[1].toUpperCase(), 'sequence in the code');
    for (const m of text.matchAll(/\bNEXTVAL\s*\(\s*'([\w$.]+)'/gi))
      add(m[1].toUpperCase(), 'sequence in the code');
  }
  if (pr.dialect.key === 'postgres')
    for (const e of pr.endpoints)
      for (const n of trace(pr.java, e.method).calls) if (!/^(NEXTVAL|CURRVAL)$/.test(n)) add(n, OPTIONAL);
  return out;
}

function report(pr, p) {
  const f = pr.k('work/schema-pull.md');
  const rows = [...p.objects.values()].sort((a, b) => (a.types[0] + a.name < b.types[0] + b.name ? -1 : 1));
  write(
    f,
    `# Objects from the shared database\n\n${table(
      ['Object', 'Type', 'Schema', 'Reason'],
      rows.map((o) => [o.name, o.types.join(', '), o.owner, o.why]),
    )}\n\n## Not found\n\n${table(['Name', 'Needed by'], p.missing)}\n\n## Notes\n\n${
      uniq([...p.notes, ...p.catalog.notes])
        .map((n) => `- ${n}`)
        .join('\n') || 'none'
    }\n`,
  );
  return f;
}
const some = (l, n = 10) => `${l.slice(0, n).join(', ')}${l.length > n ? `, +${l.length - n} more` : ''}`;

async function pull(pr, names, opt) {
  const servers = mcpEntries(pr.cfg.dbMcp, pr.dialect);
  if (!servers.length)
    fail(
      `No database MCP server found for ${pr.dialect.name} in .kiro/settings/mcp.json. If it has an unusual name, set "dbMcp" in ${pr.conf}`,
    );
  if (servers.length > 1)
    fail(
      `Several database servers: ${servers.map((s) => s.name).join(', ')}. Set "dbMcp" in ${pr.conf} to the one that reads SIT`,
    );
  const [{ name, server }] = servers;
  const pg = pr.dialect.key === 'postgres';
  if (!pr.approvals().dbStructure) {
    console.log(
      `testferry would start the MCP server "${name}" itself and read the structure of the database:\n- names, columns, keys, sequences, and the source code of views, routines and triggers\n- ${pg ? 'only SELECT on the system catalog pg_catalog' : 'only SELECT on the views ALL_* of Oracle, and the DDL tool of the server if it has one'}. Never a row of a table, never a change\n- Kiro does not ask for each of these calls, because they do not go through Kiro\n\nNEXT user: if this is fine, set "dbStructure": true in ${pr.rel(pr.k('approvals.json'))}`,
    );
    return 1;
  }
  const t = target(pr);
  if (opt.write) {
    const on = protectedBranch(pr.repo);
    if (on && !opt.force) fail(`The test repository is on ${on}. Create a branch first, or use --force`);
  }
  const wanted = names
    ? new Map(names.split(',').map((n) => [n.trim().toUpperCase(), 'named by you']))
    : neededNames(pr);
  if (!opt.replace)
    for (const n of [...wanted.keys()]) if (!t.fresh && routineObject(pr.init, n)) wanted.delete(n);
  if (!wanted.size) {
    console.log('Everything that the service uses is in the init schema already.');
    return 0;
  }
  const connection = await connect(server, name, pr.cfg.dbTool, pr.cfg.dbDdl);
  const catalog = new (pg ? PgCatalog : Catalog)(connection, {
    log: (m) => process.stderr.isTTY && process.stderr.write(`\r${m}   `),
  });
  try {
    const p = new (pg ? PgPull : Pull)(pr, catalog);
    if (opt.replace) p.inInit = (n) => !wanted.has(n) && Boolean(p.init.find(n));
    await p.explore(wanted);
    // Names of functions in queries may all belong to PostgreSQL itself.
    if (
      !t.fresh &&
      !p.objects.size &&
      !p.missing.length &&
      [...wanted.values()].every((w) => w === OPTIONAL)
    ) {
      console.log('Everything that the service uses is in the init schema already.');
      return 0;
    }
    if (opt.write) await p.sources();
    if (process.stderr.isTTY) process.stderr.write('\n');
    const count = {};
    for (const o of p.objects.values()) for (const k of o.types) count[k] = (count[k] || 0) + 1;
    console.log(
      `${wanted.size} names in use, ${p.objects.size} objects with everything they need: ${
        Object.entries(count)
          .sort()
          .map(([k, v]) => `${v} ${k}`)
          .join(', ') || 'none'
      }`,
    );
    if (p.missing.length) console.log(`WARN  not found or not visible: ${some(p.missing.map(([n]) => n))}`);
    const { kinds } = otherDatabases(pr.java, pr.dialect);
    if (p.missing.length && kinds.length)
      console.log(
        `note  the service also uses ${kinds.join(' and ')}. These names may belong there, not to ${pr.dialect.name}`,
      );
    if (p.ignored.size) console.log(`note  left out by "dbIgnore": ${some([...p.ignored])}`);
    if (opt.write) p.notes.push(...p.inspect());
    const notes = uniq([...p.notes, ...catalog.notes]);
    notes.slice(0, 12).forEach((n) => console.log(`WARN  ${n}`));
    if (notes.length > 12) console.log(`WARN  ${notes.length - 12} more in the report`);
    console.log(`READ  ${pr.rel(report(pr, p))}`);
    if (!opt.write) {
      console.log(
        `\nNothing written yet. ${t.fresh ? `The folder ${t.rel} will be created` : `They will be added to ${t.rel}`} in the test repository.\nRUN  ${pr.cmd(`schema pull${names ? ` ${names}` : ''} --write`)}`,
      );
      return 0;
    }
    const r = addObjects(pr, p.sql, { replace: Boolean(opt.replace), grants: [...p.grants].sort() });
    console.log(`Added ${r.added.length} files to ${r.rel}`.replace('files', r.file ? 'objects' : 'files'));
    if (r.kept.length)
      console.log(
        `kept    ${some(r.kept)}: they exist already and differ. To replace one: schema pull <name> --replace --write`,
      );
    if (r.file && p.grants.size)
      console.log(`WARN  the database user of the tests needs: ${some([...p.grants])}`);
    return p.missing.length ? 1 : 0;
  } finally {
    connection.close();
  }
}

module.exports = { neededNames, Pull, pull };
