'use strict';
const { fail, uniq } = require('./util');
const { Catalog, chunk } = require('./catalog');

// Reads the structure of a PostgreSQL database from its catalog pg_catalog. Every user may read it. Only structure is
// read, never a row of a table. PostgreSQL 11 or newer.

const PIECE = 450;
// The same form of a result as for Oracle: hexadecimal text between marks.
function wrap(kind, { fields, from, order }, first, last) {
  const all = fields.map((f) => `COALESCE((${f})::text, '')`);
  return `SELECT 'TF.' || RN || '.' || C || '.' || R || '.' || P || '.' || N || '.' || ENCODE(CONVERT_TO(SUBSTR(T, (P - 1) * ${PIECE} + 1, ${PIECE}), 'UTF8'), 'hex') || '.' AS TF_${kind}
FROM (SELECT T, R, P, N, ROW_NUMBER() OVER (ORDER BY R, P) RN, COUNT(*) OVER () C
  FROM (SELECT T, R, GREATEST(1, CEIL(LENGTH(T) / ${PIECE}.0))::int N
    FROM (SELECT ${all.join(' || CHR(31) || ')} T, ROW_NUMBER() OVER (ORDER BY ${order || fields.join(', ')}) R FROM ${from}) A) B
  CROSS JOIN LATERAL GENERATE_SERIES(1, N) P) X
WHERE RN BETWEEN ${first} AND ${last}
ORDER BY RN`;
}
// Names in quotes may hold almost everything.
const NAME = /^[^'\\\p{Cc}]+$/u;
const SYSTEM = "('pg_catalog', 'information_schema', 'pg_toast')";
// The extension that an object belongs to.
const extension = (catalog, oid) =>
  `(SELECT E.extname FROM pg_depend X JOIN pg_extension E ON E.oid = X.refobjid WHERE X.deptype = 'e' AND X.classid = '${catalog}'::regclass AND X.objid = ${oid} LIMIT 1)`;

class PgCatalog extends Catalog {
  text(...args) {
    return wrap(...args);
  }
  isName(n) {
    return NAME.test(n);
  }
  // Objects are followed by their number. A number cannot be refused because of a word in it.
  async byId(kind, ids, spec, size = 200) {
    const out = [];
    for (const part of chunk(
      uniq(ids).filter((x) => /^\d+$/.test(x)),
      size,
    ))
      out.push(...(await this.rows(kind, spec(part.join(', ')))));
    return out;
  }
  async session() {
    const [r] = await this.rows('SESSION', {
      fields: [
        "'ok'",
        'CURRENT_SCHEMA()',
        "ARRAY_TO_STRING(CURRENT_SCHEMAS(false), ',')",
        "CURRENT_SETTING('server_version_num')",
      ],
      from: '(SELECT 1) S',
      order: '1',
    });
    if (!r || r[0] !== 'ok')
      fail('testferry cannot read the results of the MCP server. Does its tool return the rows of a query?');
    this.version = Number(r[3]);
    if (this.version < 110000) fail('testferry needs PostgreSQL 11 or newer');
    return { schema: r[1], path: r[2].split(',').filter(Boolean) };
  }
  static relation = ['N.nspname', 'C.relname', "'rel'", 'C.oid', 'C.relkind', extension('pg_class', 'C.oid')];
  static routine = ['N.nspname', 'P.proname', "'proc'", 'P.oid', 'P.prokind', extension('pg_proc', 'P.oid')];
  static type = [
    'N.nspname',
    'T.typname',
    "'type'",
    'T.oid',
    "COALESCE((SELECT 'rel ' || C.oid FROM pg_class C WHERE C.oid = T.typrelid AND C.relkind <> 'c'), T.typtype::text)",
    extension('pg_type', 'T.oid'),
  ];
  static fromRelations = `pg_class C JOIN pg_namespace N ON N.oid = C.relnamespace WHERE N.nspname NOT IN ${SYSTEM} AND C.relpersistence <> 't' AND C.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')`;
  static fromRoutines = `pg_proc P JOIN pg_namespace N ON N.oid = P.pronamespace WHERE N.nspname NOT IN ${SYSTEM} AND P.prokind IN ('f', 'p', 'w')`;
  static fromTypes = `pg_type T JOIN pg_namespace N ON N.oid = T.typnamespace WHERE N.nspname NOT IN ${SYSTEM}`;
  async named(names) {
    const plain = (column) => (l) => `UPPER(${column}) IN (${l})`;
    return [
      ...(await this.byName('RELATIONS', names, (l) => ({
        fields: PgCatalog.relation,
        from: `${PgCatalog.fromRelations} AND ${plain('C.relname')(l)}`,
      }))),
      ...(await this.byName('ROUTINES', names, (l) => ({
        fields: PgCatalog.routine,
        from: `${PgCatalog.fromRoutines} AND ${plain('P.proname')(l)}`,
      }))),
    ];
  }
  async numbered(refs) {
    const of = (kind) => refs.filter((r) => r[0] === kind).map((r) => r[1]);
    return [
      ...(await this.byId('RELATIONS', of('rel'), (l) => ({
        fields: PgCatalog.relation,
        from: `${PgCatalog.fromRelations} AND C.oid IN (${l})`,
      }))),
      ...(await this.byId('ROUTINES', of('proc'), (l) => ({
        fields: PgCatalog.routine,
        from: `${PgCatalog.fromRoutines} AND P.oid IN (${l})`,
      }))),
      ...(await this.byId('TYPES', of('type'), (l) => ({
        fields: PgCatalog.type,
        from: `${PgCatalog.fromTypes} AND T.oid IN (${l})`,
      }))),
    ];
  }
  // What tables, views and their parts refer to: [number, kind, number, reason].
  // Reasons: type, default, check, parent, trigger, view, index.
  references(ids) {
    const kind =
      "CASE D.refclassid WHEN 'pg_class'::regclass THEN 'rel' WHEN 'pg_proc'::regclass THEN 'proc' ELSE 'type' END";
    const wanted =
      "D.refclassid IN ('pg_class'::regclass, 'pg_proc'::regclass, 'pg_type'::regclass) AND D.deptype <> 'i'";
    return this.byId('REFERENCES', ids, (l) => ({
      fields: ['Q.A', 'Q.K', 'Q.B', 'Q.W'],
      from: `(SELECT A.attrelid A, 'type' K, CASE WHEN T.typelem <> 0 AND T.typlen = -1 THEN T.typelem ELSE T.oid END B, 'type' W FROM pg_attribute A JOIN pg_type T ON T.oid = A.atttypid WHERE A.attnum > 0 AND NOT A.attisdropped AND A.attrelid IN (${l})
UNION SELECT F.adrelid, ${kind}, D.refobjid, 'default' FROM pg_attrdef F JOIN pg_depend D ON D.classid = 'pg_attrdef'::regclass AND D.objid = F.oid WHERE ${wanted} AND D.refobjid <> F.adrelid AND F.adrelid IN (${l})
UNION SELECT K.conrelid, ${kind}, D.refobjid, 'check' FROM pg_constraint K JOIN pg_depend D ON D.classid = 'pg_constraint'::regclass AND D.objid = K.oid WHERE K.contype = 'c' AND ${wanted} AND D.refobjid <> K.conrelid AND K.conrelid IN (${l})
UNION SELECT K.conrelid, 'rel', K.confrelid, 'parent' FROM pg_constraint K WHERE K.contype = 'f' AND K.confrelid <> K.conrelid AND K.conrelid IN (${l})
UNION SELECT G.tgrelid, 'proc', G.tgfoid, 'trigger' FROM pg_trigger G WHERE NOT G.tgisinternal AND G.tgenabled <> 'D' AND G.tgrelid IN (${l})
UNION SELECT I.indrelid, 'proc', D.refobjid, 'index' FROM pg_index I JOIN pg_depend D ON D.classid = 'pg_class'::regclass AND D.objid = I.indexrelid AND D.refclassid = 'pg_proc'::regclass WHERE I.indisunique AND I.indrelid IN (${l})
UNION SELECT W.ev_class, ${kind}, D.refobjid, 'view' FROM pg_rewrite W JOIN pg_depend D ON D.classid = 'pg_rewrite'::regclass AND D.objid = W.oid WHERE ${wanted} AND D.refobjid <> W.ev_class AND W.ev_class IN (${l})) Q`,
    }));
  }
  // What types are made of.
  typeReferences(ids) {
    return this.byId('TYPE_REFERENCES', ids, (l) => ({
      fields: ['Q.A', 'Q.K', 'Q.B'],
      from: `(SELECT T.oid A, 'type' K, T.typbasetype B FROM pg_type T WHERE T.typtype = 'd' AND T.oid IN (${l})
UNION SELECT T.oid, 'type', T.typelem FROM pg_type T WHERE T.typelem <> 0 AND T.typlen = -1 AND T.oid IN (${l})
UNION SELECT T.oid, 'proc', D.refobjid FROM pg_type T JOIN pg_constraint K ON K.contypid = T.oid JOIN pg_depend D ON D.classid = 'pg_constraint'::regclass AND D.objid = K.oid AND D.refclassid = 'pg_proc'::regclass WHERE T.oid IN (${l})
UNION SELECT T.oid, 'type', A.atttypid FROM pg_type T JOIN pg_class C ON C.oid = T.typrelid AND C.relkind = 'c' JOIN pg_attribute A ON A.attrelid = C.oid AND A.attnum > 0 AND NOT A.attisdropped WHERE T.oid IN (${l})) Q`,
    }));
  }
  // [number, definition, language, needs a table for its signature, types of the signature]
  routines(ids) {
    const types =
      'UNNEST(ARRAY_APPEND(COALESCE(P.proallargtypes, P.proargtypes::oid[]), P.prorettype)) U(id) JOIN pg_type T ON T.oid = U.id LEFT JOIN pg_type E ON E.oid = T.typelem AND T.typlen = -1';
    return this.byId(
      'ROUTINE_TEXTS',
      ids,
      (l) => ({
        fields: [
          'P.oid',
          'L.lanname',
          // A body in standard SQL is checked at once, so its tables have to be there.
          `${this.version >= 140000 ? '(P.prosqlbody IS NOT NULL)::int + ' : ''}(SELECT COUNT(*) FROM ${types} JOIN pg_class C ON C.oid = COALESCE(NULLIF(E.typrelid, 0), T.typrelid) AND C.relkind <> 'c')`,
          `(SELECT STRING_AGG(DISTINCT COALESCE(E.oid, T.oid)::text, ',') FROM ${types})`,
          'pg_get_functiondef(P.oid)',
        ],
        from: `pg_proc P JOIN pg_language L ON L.oid = P.prolang WHERE P.oid IN (${l})`,
        order: 'P.oid',
      }),
      20,
    );
  }
  columns(ids) {
    const generated = this.version >= 120000 ? 'A.attgenerated' : "''";
    return this.byId('COLUMNS', ids, (l) => ({
      fields: [
        'A.attrelid',
        'A.attname',
        'FORMAT_TYPE(A.atttypid, A.atttypmod)',
        'A.attnotnull',
        'A.attidentity',
        generated,
        "CASE WHEN A.attcollation <> T.typcollation THEN (SELECT QUOTE_IDENT(N.nspname) || '.' || QUOTE_IDENT(O.collname) FROM pg_collation O JOIN pg_namespace N ON N.oid = O.collnamespace WHERE O.oid = A.attcollation) END",
        'PG_GET_EXPR(F.adbin, F.adrelid)',
      ],
      from: `pg_attribute A JOIN pg_type T ON T.oid = A.atttypid LEFT JOIN pg_attrdef F ON F.adrelid = A.attrelid AND F.adnum = A.attnum WHERE A.attnum > 0 AND NOT A.attisdropped AND A.attrelid IN (${l})`,
      order: 'A.attrelid, A.attnum',
    }));
  }
  // [number of the table, name, type, number of the parent, definition]
  constraints(ids) {
    return this.byId('CONSTRAINTS', ids, (l) => ({
      fields: ['K.conrelid', 'K.conname', 'K.contype', 'K.confrelid', 'PG_GET_CONSTRAINTDEF(K.oid)'],
      from: `pg_constraint K WHERE K.contype IN ('p', 'u', 'c', 'f', 'x') AND K.conrelid IN (${l})`,
      order: "K.conrelid, POSITION(K.contype::text IN 'pucxf'), K.conname",
    }));
  }
  // Unique indexes that are not part of a constraint. They decide which rows are possible.
  indexes(ids) {
    return this.byId('INDEXES', ids, (l) => ({
      fields: ['I.indrelid', 'PG_GET_INDEXDEF(I.indexrelid)'],
      from: `pg_index I WHERE I.indisunique AND I.indisvalid AND NOT EXISTS (SELECT 1 FROM pg_constraint K WHERE K.conindid = I.indexrelid AND K.contype IN ('p', 'u', 'x')) AND I.indrelid IN (${l})`,
    }));
  }
  triggers(ids) {
    return this.byId('TRIGGERS', ids, (l) => ({
      fields: ['G.tgrelid', 'G.tgname', 'PG_GET_TRIGGERDEF(G.oid)'],
      from: `pg_trigger G WHERE NOT G.tgisinternal AND G.tgenabled <> 'D' AND G.tgrelid IN (${l})`,
    }));
  }
  sequences(ids) {
    return this.byId('SEQUENCES', ids, (l) => ({
      fields: [
        'S.seqrelid',
        'FORMAT_TYPE(S.seqtypid, NULL)',
        'S.seqstart',
        'S.seqincrement',
        'S.seqmin',
        'S.seqmax',
        'S.seqcache',
        'S.seqcycle',
      ],
      from: `pg_sequence S WHERE S.seqrelid IN (${l})`,
    }));
  }
  views(ids) {
    return this.byId(
      'VIEWS',
      ids,
      (l) => ({
        fields: ['C.oid', 'PG_GET_VIEWDEF(C.oid)'],
        from: `pg_class C WHERE C.oid IN (${l})`,
        order: 'C.oid',
      }),
      20,
    );
  }
  // [number, kind, text]: labels of an enum, the definition of a domain, or the columns of a composite type.
  types(ids) {
    return this.byId('TYPE_TEXTS', ids, (l) => ({
      fields: [
        'T.oid',
        'T.typtype',
        "CASE T.typtype WHEN 'e' THEN (SELECT STRING_AGG(QUOTE_LITERAL(E.enumlabel), ', ' ORDER BY E.enumsortorder) FROM pg_enum E WHERE E.enumtypid = T.oid) WHEN 'd' THEN FORMAT_TYPE(T.typbasetype, T.typtypmod) || COALESCE(' DEFAULT ' || T.typdefault, '') || CASE WHEN T.typnotnull THEN ' NOT NULL' ELSE '' END || COALESCE((SELECT STRING_AGG(' CONSTRAINT ' || QUOTE_IDENT(K.conname) || ' ' || PG_GET_CONSTRAINTDEF(K.oid), '' ORDER BY K.conname) FROM pg_constraint K WHERE K.contypid = T.oid AND K.contype = 'c'), '') WHEN 'c' THEN (SELECT STRING_AGG(QUOTE_IDENT(A.attname) || ' ' || FORMAT_TYPE(A.atttypid, A.atttypmod), ', ' ORDER BY A.attnum) FROM pg_attribute A WHERE A.attrelid = T.typrelid AND A.attnum > 0 AND NOT A.attisdropped) END",
      ],
      from: `pg_type T WHERE T.oid IN (${l})`,
      order: 'T.oid',
    }));
  }
}

module.exports = { PgCatalog, NAME, wrap };
