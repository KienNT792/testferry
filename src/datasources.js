'use strict';
const { read, walk, uniq } = require('./util');

// The databases of a service, from its settings and its build file. testferry sets up, fills and reads one of them,
// Oracle or PostgreSQL. It has to name the others, and must not lead their addresses to the container of that one.
const KINDS = {
  Oracle: /jdbc:oracle|OracleDriver|\boracle\b/i,
  'SQL Server': /sqlserver|mssql/i,
  PostgreSQL: /postgres/i,
  'MySQL or MariaDB': /mysql|mariadb/i,
  MongoDB: /mongodb|\bmongo\b/i,
  DB2: /\bdb2\b/i,
};
const ADDRESS = /jdbc:oracle|OracleDriver/i;
const kindOf = (text) =>
  ADDRESS.test(text) ? 'Oracle' : Object.keys(KINDS).find((k) => KINDS[k].test(text));
const prefix = (key) => key.split('.').slice(0, -1).join('.');

function databases(java) {
  const groups = new Map();
  for (const [key, value] of java.settings) {
    if (
      !/datasource|jdbc|r2dbc|database|(^|[.-])db([.-]|$)|sqlserver|mssql|mongo/i.test(key) &&
      !/^\$?\{?.*jdbc:/.test(value)
    )
      continue;
    // The type of a database is also visible in the name of a driver or a dialect next to the address.
    groups.set(prefix(key), `${groups.get(prefix(key)) || prefix(key)} ${key.split('.').pop()} ${value}`);
  }
  const found = [...groups]
    .map(([name, text]) => ({ prefix: name, kind: kindOf(text) }))
    .filter((f) => f.kind);
  const build = walk(java.dir, ['.xml', '.gradle', '.kts'])
    .filter((f) => /(pom\.xml|build\.gradle(\.kts)?)$/.test(f))
    .map(read)
    .join('\n');
  for (const [kind, driver] of [
    ['Oracle', /ojdbc\d/],
    ['SQL Server', /mssql-jdbc/],
    ['PostgreSQL', /org\.postgresql/],
    ['MySQL or MariaDB', /mysql-connector|mariadb-java-client/],
  ])
    if (driver.test(build) && !found.some((f) => f.kind === kind)) found.push({ prefix: '', kind });
  return found;
}
// The database that testferry works with. With both, Oracle counts, until "dbKind" says something else.
function mainDatabase(java) {
  const kinds = databases(java).map((f) => f.kind);
  return kinds.includes('PostgreSQL') && !kinds.includes('Oracle') ? 'postgres' : 'oracle';
}
function otherDatabases(java, main) {
  const found = databases(java).filter((f) => f.kind !== main.name);
  return {
    kinds: uniq(found.map((f) => f.kind)),
    list: found,
    // Does a setting belong to one of them?
    owns: (key) => found.some((f) => f.prefix && key.startsWith(`${f.prefix.replace(/\.hikari$/, '')}.`)),
  };
}

module.exports = { mainDatabase, otherDatabases };
