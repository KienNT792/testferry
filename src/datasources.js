'use strict';
const { read, walk, uniq } = require('./util');

// Databases of a service that are not Oracle. testferry writes no container, schema or data for them, so it has to say
// so, and must not lead their addresses to the Oracle container.
const KINDS = {
  'SQL Server': /sqlserver|mssql/i,
  PostgreSQL: /postgres/i,
  'MySQL or MariaDB': /mysql|mariadb/i,
  MongoDB: /mongodb|\bmongo\b/i,
  DB2: /\bdb2\b/i,
};
const kindOf = (text) => Object.keys(KINDS).find((k) => KINDS[k].test(text));
const prefix = (key) => key.split('.').slice(0, -1).join('.');

function otherDatabases(java) {
  const groups = new Map();
  for (const [key, value] of java.settings) {
    if (
      !/datasource|jdbc|database|(^|[.-])db([.-]|$)|sqlserver|mssql|mongo/i.test(key) &&
      !/^\$?\{?.*jdbc:/.test(value)
    )
      continue;
    // The type of a database is also visible in the name of a driver or a dialect next to the address.
    groups.set(prefix(key), `${groups.get(prefix(key)) || prefix(key)} ${key.split('.').pop()} ${value}`);
  }
  const found = [...groups]
    .filter(([, text]) => !/jdbc:oracle|OracleDriver/i.test(text) && kindOf(text))
    .map(([name, text]) => ({ prefix: name, kind: kindOf(text) }));
  const build = walk(java.dir, ['.xml', '.gradle', '.kts'])
    .filter((f) => /(pom\.xml|build\.gradle(\.kts)?)$/.test(f))
    .map(read)
    .join('\n');
  for (const [kind, driver] of [
    ['SQL Server', /mssql-jdbc/],
    ['PostgreSQL', /org\.postgresql/],
    ['MySQL or MariaDB', /mysql-connector|mariadb-java-client/],
  ])
    if (driver.test(build) && !found.some((f) => f.kind === kind)) found.push({ prefix: '', kind });
  return {
    kinds: uniq(found.map((f) => f.kind)),
    list: found,
    // Does a setting belong to one of them?
    owns: (key) => found.some((f) => f.prefix && key.startsWith(`${f.prefix.replace(/\.hikari$/, '')}.`)),
  };
}

module.exports = { otherDatabases };
