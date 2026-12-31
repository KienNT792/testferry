'use strict';

// What differs between the databases that testferry can set up, fill and read: Oracle and PostgreSQL.

const words = (t) => new Set(t.split(/\s+/));
const ORACLE_WORDS = words(
  'ACCESS ADD ALL ALTER AND ANY AS ASC AUDIT BETWEEN BY CHAR CHECK CLUSTER COLUMN COMMENT COMPRESS CONNECT CREATE CURRENT DATE DECIMAL DEFAULT DELETE DESC DISTINCT DROP ELSE EXCLUSIVE EXISTS FILE FLOAT FOR FROM GRANT GROUP HAVING IDENTIFIED IMMEDIATE IN INCREMENT INDEX INITIAL INSERT INTEGER INTERSECT INTO IS LEVEL LIKE LOCK LONG MAXEXTENTS MINUS MODE MODIFY NOAUDIT NOCOMPRESS NOT NOWAIT NULL NUMBER OF OFFLINE ON ONLINE OPTION OR ORDER PCTFREE PRIOR PUBLIC RAW RENAME RESOURCE REVOKE ROW ROWID ROWNUM ROWS SELECT SESSION SET SHARE SIZE SMALLINT START SUCCESSFUL SYNONYM SYSDATE TABLE THEN TO TRIGGER UID UNION UNIQUE UPDATE USER VALIDATE VALUES VARCHAR VARCHAR2 VIEW WHENEVER WHERE WITH',
);
const POSTGRES_WORDS = words(
  'ALL ANALYSE ANALYZE AND ANY ARRAY AS ASC ASYMMETRIC AUTHORIZATION BINARY BOTH CASE CAST CHECK COLLATE COLLATION COLUMN CONCURRENTLY CONSTRAINT CREATE CROSS CURRENT_CATALOG CURRENT_DATE CURRENT_ROLE CURRENT_SCHEMA CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER DEFAULT DEFERRABLE DESC DISTINCT DO ELSE END EXCEPT FALSE FETCH FOR FOREIGN FREEZE FROM FULL GRANT GROUP HAVING ILIKE IN INITIALLY INNER INTERSECT INTO IS ISNULL JOIN LATERAL LEADING LEFT LIKE LIMIT LOCALTIME LOCALTIMESTAMP NATURAL NOT NOTNULL NULL OFFSET ON ONLY OR ORDER OUTER OVERLAPS PLACING PRIMARY REFERENCES RETURNING RIGHT SELECT SESSION_USER SIMILAR SOME SYMMETRIC SYSTEM_USER TABLE TABLESAMPLE THEN TO TRAILING TRUE UNION UNIQUE USER USING VARIADIC VERBOSE WHEN WHERE WINDOW WITH',
);

const DIALECTS = {
  oracle: {
    key: 'oracle',
    name: 'Oracle',
    port: '1521',
    service: 'XEPDB1',
    // How the name of a server in the Kiro settings may show the database.
    server: /oracle|sqlcl|sqlplus/i,
    driver: {
      group: 'com.oracle.database.jdbc',
      artifact: 'ojdbc8',
      key: /ojdbc\d*/,
      seen: 'oracle\\.jdbc\\.',
    },
    ask: {
      image: 'Oracle image, for example gvenzl/oracle-xe:21-slim-faststart',
      service: 'Oracle service name, for example XEPDB1',
      initFolder:
        'Folder whose scripts the image runs at its first start, for example /container-entrypoint-initdb.d',
    },
    jdbc: (host, port, service) => `jdbc:oracle:thin:@${host}:${port}/${service}`,
    isJdbc: /^jdbc:oracle/i,
    simple: (n) => /^[A-Z][A-Z\d_$#]*$/.test(n) && !ORACLE_WORDS.has(n),
    fold: (n) => n.toUpperCase(),
  },
  postgres: {
    key: 'postgres',
    name: 'PostgreSQL',
    port: '5432',
    service: 'app',
    server: /postgres|psql|pgsql|(^|[-_ /])pg([-_ /]|$)/i,
    driver: {
      group: 'org.postgresql',
      artifact: 'postgresql',
      key: /^org\.postgresql:postgresql$/,
      seen: 'org\\.postgresql\\.',
    },
    ask: {
      image: 'PostgreSQL image, for example postgres:16-alpine',
      service: 'Name of the temporary database, for example app',
      initFolder:
        'Folder whose scripts the image runs at its first start, for example /docker-entrypoint-initdb.d',
    },
    jdbc: (host, port, service) => `jdbc:postgresql://${host}:${port}/${service}`,
    isJdbc: /^jdbc:postgresql/i,
    simple: (n) => /^[a-z_][a-z\d_$]*$/.test(n) && !POSTGRES_WORDS.has(n.toUpperCase()),
    fold: (n) => n.toLowerCase(),
  },
};
const ALIASES = { postgresql: 'postgres', pg: 'postgres', oracle: 'oracle', postgres: 'postgres' };
const dialectOf = (name) => DIALECTS[ALIASES[String(name || 'oracle').toLowerCase()]];

// A name as it has to stand in SQL. "exact" is the name in the dictionary of the database.
const quoted = (d, exact) => (d.simple(exact) ? exact : `"${exact.replace(/"/g, '""')}"`);
// The same for a name as somebody wrote it: folded when it had no quotes. It may have a schema in front.
const written = (d, raw) =>
  (raw.match(/"(?:[^"]|"")*"|[^\s."]+/g) || [])
    .map((p) => (p.startsWith('"') ? quoted(d, p.slice(1, -1).replace(/""/g, '"')) : d.fold(p)))
    .join('.');

module.exports = { DIALECTS, dialectOf, quoted, written };
